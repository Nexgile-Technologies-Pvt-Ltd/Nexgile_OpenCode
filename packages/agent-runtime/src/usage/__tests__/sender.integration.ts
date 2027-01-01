/** Reports of the use that go out by themselves, with the real tables (SEE-4, #2197): when each one is due, who gets it, and what happens when a way, a person or a program is gone. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import type { InsideRules } from '../../http/inside.ts'
import { type Mail, MailDelayed, MailRefused } from '../../people/mail/mailer.ts'
import { isSigned, Receiver } from '../../programs/testing/index.ts'
import {
  type AreaTx, getPersonInArea, giveRole, listAreaEvents, listLastUseSends, listTroubles, listUseReportTimes, putArea, putPerson, takeEveryRole, takeUseSends, type UseSums,
} from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { keyOfSecret } from '../../triggers/index.ts'
import { type MadeForSending, MOST_CALL_BYTES, MOST_MAIL_BYTES, type PlannedReport, plannedSchema, REPORT_NOT_SENT, ReportSender, SEND_TIMES, type SenderOptions } from '../index.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const SECRET = `whsec_${Buffer.from('a secret of the tests, long enough').toString('base64')}`
const NEWER = `whsec_${Buffer.from('the secret that came after the first').toString('base64')}`
/** A Wednesday. The next Monday, 4 January, 7 o'clock in Berlin, is due at 06:00. */
const START = '2026-12-30T10:00:00.000Z'
const MONDAY = '2027-01-04T06:00:00.000Z'
const TOTAL: UseSums = { costUsd: '12.5', runs: 40, people: 3, before: null, firstWord: null, score: null, ofRuns: null } as unknown as UseSums

const PEOPLE: Record<string, { email: string | null; roles: string[] }> = {
  ada: { email: 'ada@acme.test', roles: ['administrator'] },
  audra: { email: 'audra@acme.test', roles: ['auditor'] },
  otto: { email: 'otto@acme.test', roles: ['operator'] },
  olga: { email: 'olga@acme.test', roles: ['operator'] },
  nils: { email: null, roles: ['operator'] },
  mia: { email: 'mia@acme.test', roles: ['employee'] },
}

let t: TestStore
let sql: SQL
let receiver: Receiver
const clock = { at: new Date(START), now() { return this.at } }
const inside: InsideRules = { insideHosts: ['127.0.0.1'], isOverProxy: () => false }
let rules: Record<string, PlannedReport> = {}
let keys: Record<string, string[] | null> = {}
let mails: Mail[] = []
let mailFails: ((mail: Mail) => Error | null) | null = null
let made: Array<{ report: PlannedReport; at: string }> = []
let makes: (planned: PlannedReport, at: Date) => Promise<MadeForSending | 'counting'>
let log: Array<{ event: string; details: Record<string, unknown> }> = []

const file = (bytes = 100): MadeForSending['file'] => ({ name: 'use.csv', type: 'text/csv', as: 'csv', bytes: new TextEncoder().encode('x'.repeat(bytes)) })
const report = (change: Partial<MadeForSending> = {}): MadeForSending => ({
  days: { from: '2026-12-28', to: '2027-01-03' }, beside: null, total: TOTAL, file: file(), link: 'https://agents.acme.test/console/areas/finance/cost?time=days', route: 'https://agents.acme.test/api/v1/areas/finance/usage/report?format=csv', ...change,
})
const inFinance = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)
function sender(more: Partial<SenderOptions> = {}): ReportSender {
  const said = (event: string, details: Record<string, unknown>): void => void log.push({ event, details })
  return new ReportSender({
    store: t.store, clock, rulesOf: () => rules, make: (_area, planned, at) => {
      made.push({ report: planned, at: at.toISOString() })
      return makes(planned, at)
    },
    mailer: { send: async (mail) => {
      const error = mailFails?.(mail)
      if (error) throw error
      mails.push(mail)
    } },
    keysOf: async (_area, name) => {
      const found = keys[name]
      if (!found) throw new Error('nobody can read it')
      return found.map((one) => keyOfSecret(one)!)
    },
    sending: { fetch, inside, withinMs: 1_000 }, log: { info: said, warn: said }, ...more,
  })
}
const rule = (name: string, to: object, more: object = {}): PlannedReport => (rules[name] = plannedSchema.parse({ what: { time: 'last_week', by: 'agent' }, each: 'monday', to, ...more }))
const mailTo = (...roles: string[]) => ({ by: 'email', roles })
const hook = (named = 'bi') => ({ by: 'webhook', address: receiver.address('use'), secret: { named } })
/** What one copy of the program does each half minute. */
async function step(one: ReportSender): Promise<void> {
  await one.round('finance')
  while ((await one.send('finance')) > 0);
}
async function goTo(at: string | Date, one: ReportSender): Promise<void> {
  clock.at = new Date(at)
  await step(one)
}
const later = (ms: number, one: ReportSender): Promise<void> => goTo(new Date(clock.at.getTime() + ms), one)
const sends = async () => (await inFinance(listLastUseSends)).map(({ report: name, personId, state, code, tries }) => [name, personId, state, code, tries])
const troubles = async () => (await inFinance((tx) => listTroubles(tx))).filter(({ code }) => code === REPORT_NOT_SENT).map(({ about, message }) => ({ about, message }))
let before = 0
const allEvents = async () => (await inFinance((tx) => listAreaEvents(tx, { limit: 1000 }))).filter(({ type }) => type.startsWith('report.')).toReversed()
const events = async (): Promise<Array<Record<string, unknown>>> => (await allEvents()).slice(before).map(({ type, details }) => ({ type, ...details }))
const tos = () => mails.map(({ to }) => to).toSorted()

beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 2 })
  receiver = new Receiver()
  await t.store.asAdministrator(async (tx) => {
    for (const [id, { email }] of Object.entries(PEOPLE)) await putPerson(tx, { id, issuer: 'https://id.example.com', subject: id, email, name: id, at: clock.at })
  })
  await sql`update areas set time_zone = 'Europe/Berlin' where id = 'finance'`
})
afterAll(async () => {
  await receiver?.stop()
  await sql?.close()
  await t?.drop()
})
beforeEach(async () => {
  clock.at = new Date(START)
  for (const table of ['use_report_sends', 'use_report_times', 'troubles', 'recoveries', 'area_roles']) await sql.unsafe(`delete from ${table}`)
  await inFinance(async (tx) => {
    for (const [personId, { roles }] of Object.entries(PEOPLE)) for (const role of roles) await giveRole(tx, { personId, role, by: 'ada', at: clock.at })
  })
  rules = {}
  keys = { bi: [SECRET] }
  mails = []
  mailFails = null
  made = []
  makes = async () => report()
  log = []
  receiver.got.length = 0
  receiver.says = 200
  before = (await allEvents()).length
})

describe('a report', () => {
  test('of an area that is there for tests says so in its subject', async () => {
    const area = { id: 'finance', name: 'Finance', timeZone: 'Europe/Berlin', at: clock.at }
    await t.store.asAdministrator((tx) => putArea(tx, { ...area, settings: { forTests: true } }))
    try {
      const one = sender()
      rule('week', { ...mailTo('administrator'), language: 'de' }, { title: 'Woche' })
      await step(one)
      await goTo(MONDAY, one)
      expect(mails.map(({ subject }) => subject)).toEqual(['Test: Woche: 28. Dezember 2026 bis 3. Januar 2027'])
      expect(mails[0]!.text).toContain('des Bereichs Finance (Testbereich), ')
    } finally {
      await t.store.asAdministrator((tx) => putArea(tx, area))
    }
  })

  test('goes out on its Monday at its time, once, to everybody with this role, with the file and the words of its language', async () => {
    const one = sender()
    rule('week', { ...mailTo('operator'), language: 'de' }, { title: 'Woche' })
    await step(one)
    expect([await inFinance(listUseReportTimes), mails]).toEqual([[{ report: 'week', line: '0 7 * * 1 Europe/Berlin', nextAt: new Date(MONDAY) }], []])
    await goTo('2027-01-04T05:59:59.000Z', one)
    expect(mails).toEqual([])
    await goTo('2027-01-04T06:00:20.000Z', one)
    expect(tos()).toEqual(['olga@acme.test', 'otto@acme.test'])
    // made once for both, as it was due
    expect(made.map(({ at }) => at)).toEqual([MONDAY])
    expect(mails[0]).toMatchObject({ subject: 'Woche: 28. Dezember 2026 bis 3. Januar 2027', files: [{ name: 'use.csv', type: 'text/csv', bytes: file().bytes }] })
    expect(new Set(mails.map(({ id }) => id)).size).toBe(2)
    expect(await sends()).toEqual([['week', 'nils', 'left_out', 'no_address', 0], ['week', 'olga', 'sent', null, 1], ['week', 'otto', 'sent', null, 1]])
    for (let hours = 0; hours < 6 * 24; hours += 12) await later(12 * HOUR, one)
    expect(mails).toHaveLength(2)
    await goTo('2027-01-11T06:00:00.000Z', one)
    expect([mails.length, made.at(-1)!.at]).toEqual([4, '2027-01-11T06:00:00.000Z'])
    const [left, first] = await events()
    expect(left).toEqual({ type: 'report.left_out', report: 'week', person: 'nils', why: 'no_address', due: MONDAY })
    expect(first).toEqual({ type: 'report.sent', report: 'week', person: expect.any(String), due: MONDAY, from: '2026-12-28', until: '2027-01-03' })
    // one of them has no address, and the others got it
    expect(await troubles()).toEqual([])
  })

  test('of the first of a month keeps to its own day, beside one of each Monday', async () => {
    const one = sender()
    rule('week', mailTo('administrator'))
    rule('month', mailTo('auditor'), { each: 'month', at: '18:30' })
    await step(one)
    await goTo('2027-01-01T17:30:00.000Z', one)
    expect(tos()).toEqual(['audra@acme.test'])
    await goTo(MONDAY, one)
    expect(tos()).toEqual(['ada@acme.test', 'audra@acme.test'])
    expect((await inFinance(listUseReportTimes)).map(({ nextAt }) => nextAt.toISOString())).toEqual(['2027-02-01T17:30:00.000Z', '2027-01-11T06:00:00.000Z'])
  })

  test('that somebody makes, changes, switches on or brings back goes out at the next time and never at once', async () => {
    const one = sender()
    rule('week', mailTo('administrator'))
    await step(one)
    // it was due at seven; at eight somebody moves it to six
    clock.at = new Date('2027-01-04T05:30:00.000Z')
    rule('week', mailTo('administrator'), { at: '06:00' })
    await step(one)
    expect(mails).toEqual([])
    expect((await inFinance(listUseReportTimes))[0]!.nextAt.toISOString()).toBe('2027-01-11T05:00:00.000Z')
    rules = {}
    await step(one)
    expect(await inFinance(listUseReportTimes)).toEqual([])
    rule('week', mailTo('administrator'), { on: false })
    await goTo('2027-01-18T12:00:00.000Z', one)
    rule('week', mailTo('administrator'))
    await step(one)
    expect(mails).toEqual([])
    await goTo('2027-01-25T06:00:00.000Z', one)
    expect(mails).toHaveLength(1)
    // the area moves: planned anew too
    await sql`update areas set time_zone = 'America/New_York' where id = 'finance'`
    try {
      await goTo('2027-02-01T07:00:00.000Z', one)
      expect(mails).toHaveLength(1)
      expect((await inFinance(listUseReportTimes))[0]!.nextAt.toISOString()).toBe('2027-02-01T12:00:00.000Z')
    } finally {
      await sql`update areas set time_zone = 'Europe/Berlin' where id = 'finance'`
    }
  })

  test('is not sent five times when no program ran for five weeks: the last one alone, for its days', async () => {
    const one = sender()
    rule('week', mailTo('administrator'))
    await step(one)
    await goTo('2027-02-03T09:00:00.000Z', one)
    expect([mails.length, made.map(({ at }) => at)]).toEqual([1, ['2027-02-01T06:00:00.000Z']])
    expect((await inFinance(listUseReportTimes))[0]!.nextAt.toISOString()).toBe('2027-02-08T06:00:00.000Z')
  })

  test('belongs to one program as a whole: while it begins with the first of three people, another one takes nothing of it', async () => {
    rule('week', mailTo('operator', 'administrator'))
    await step(sender())
    clock.at = new Date(MONDAY)
    await sender().round('finance')
    const take = () => inFinance((tx) => takeUseSends(tx, { now: clock.now(), until: new Date(Date.parse(MONDAY) + HOUR), limit: 100 }))
    await sql.begin(async (other) => {
      expect(await other`select id from use_report_sends where state = 'waits' order by id limit 1 for update`).toHaveLength(1)
      expect(await take()).toEqual([])
    })
    expect((await take()).map(({ report }) => report)).toEqual(['week', 'week', 'week'])
  })

  test('is made once and goes out once, however many programs look at the same moment', async () => {
    const all = Array.from({ length: 6 }, () => sender())
    rule('week', mailTo('operator', 'administrator'))
    rule('hook', hook())
    await Promise.all(all.map((one) => step(one)))
    for (let week = 1; week <= 8; week++) {
      clock.at = new Date(Date.parse(MONDAY) + (week - 1) * 7 * DAY)
      await Promise.all(all.map((one) => step(one)))
      await Promise.all(all.map((one) => step(one)))
      expect([tos(), receiver.got.length, made.length]).toEqual([['ada@acme.test', 'olga@acme.test', 'otto@acme.test'].flatMap((to) => Array<string>(week).fill(to)), week, 2 * week])
    }
    expect((await events()).map(({ type }) => type).toSorted()).toEqual([...Array<string>(8).fill('report.left_out'), ...Array<string>(8 * 4).fill('report.sent')])
  })
})

describe('who gets it', () => {
  test('is whoever may see it on that day, also when they were named by their address: nobody else, and Problems says so', async () => {
    const one = sender()
    rule('named', { by: 'email', people: ['OTTO@acme.test', 'mia@acme.test', 'gone@acme.test'] })
    await step(one)
    await goTo(MONDAY, one)
    expect(tos()).toEqual(['otto@acme.test'])
    expect(await sends()).toEqual([['named', 'mia', 'left_out', 'may_not_see', 0], ['named', 'otto', 'sent', null, 1]])
    expect(await troubles()).toEqual([{ about: { report: 'named', way: 'people' }, message: expect.stringContaining('goes to somebody who has no role in this area any more') }])
    expect(JSON.stringify([await troubles(), await events(), log])).not.toContain('@acme.test')
    // somebody takes them out, and the next one says nothing any more
    rule('named', { by: 'email', people: ['otto@acme.test'] })
    await goTo('2027-01-11T06:00:00.000Z', one)
    expect([mails.length, await troubles()]).toEqual([2, []])
  })

  test('may be nobody, and then nothing is made', async () => {
    const one = sender()
    rule('people', { by: 'email', people: ['otto@acme.test'] }, { what: { time: 'last_week', by: 'agent', then: 'person' } })
    await step(one)
    await goTo(MONDAY, one)
    expect([mails, made, await sends()]).toEqual([[], [], [['people', 'otto', 'left_out', 'may_not_see', 0]]])
    expect((await troubles())[0]!.message).toContain('went to nobody')
  })

  test('is asked once more right before it goes out: a role that went meanwhile gets nothing', async () => {
    const one = sender()
    rule('week', mailTo('operator'))
    await step(one)
    makes = async () => {
      await inFinance((tx) => takeEveryRole(tx, 'otto'))
      return report()
    }
    await goTo(MONDAY, one)
    expect([tos(), await sends()]).toEqual([['olga@acme.test'], [['week', 'nils', 'left_out', 'no_address', 0], ['week', 'olga', 'sent', null, 1], ['week', 'otto', 'left_out', 'not_here', 1]]])
    expect(await troubles()).toEqual([])
    // with a report of people it is the right role that counts, not any
    rules = {}
    rule('people', mailTo('auditor'), { what: { time: 'last_week', by: 'person' } })
    await step(one)
    makes = async () => {
      await inFinance(async (tx) => {
        await takeEveryRole(tx, 'audra')
        await giveRole(tx, { personId: 'audra', role: 'builder', by: 'ada', at: clock.at })
      })
      return report()
    }
    await goTo('2027-01-11T06:00:00.000Z', one)
    expect([mails.length, (await sends()).find(([name]) => name === 'people')]).toEqual([1, ['people', 'audra', 'left_out', 'may_not_see', 1]])
    expect((await troubles())[0]!.message).toContain('went to nobody')
  })
})

describe('when it does not work', () => {
  test('the mail server is away for hours: each waits longer than the one before, and it arrives with the same number', async () => {
    const one = sender()
    rule('week', mailTo('administrator'))
    await step(one)
    const tried: Array<[string, string]> = []
    mailFails = ({ id }) => (tried.push([id, clock.at.toISOString().slice(11, 16)]), new MailDelayed('mia@acme.test is not here', 'ETIMEDOUT'))
    clock.at = new Date(MONDAY)
    for (let minutes = 0; minutes < 5 * 60; minutes += 5) {
      await step(one)
      clock.at = new Date(clock.at.getTime() + 5 * MINUTE)
    }
    expect(tried.map(([, at]) => at)).toEqual(['06:00', '06:05', '06:10', '06:25', '07:25', '10:25'])
    expect(await troubles()).toEqual([])
    mailFails = null
    await later(8 * HOUR, one)
    expect([mails.length, new Set([...tried.map(([id]) => id), mails[0]!.id]).size]).toEqual([1, 1])
    expect(await sends()).toEqual([['week', 'ada', 'sent', null, 7]])
  })

  test('for a day: it is given up, stands on the page Problems, and the next one that arrives takes it away', async () => {
    const one = sender()
    rule('week', mailTo('administrator'))
    await step(one)
    mailFails = () => new MailDelayed('mia@acme.test is not here', 'ETIMEDOUT')
    await goTo(MONDAY, one)
    for (let hours = 0; hours < 60; hours++) await later(HOUR, one)
    expect(await sends()).toEqual([['week', 'ada', 'failed', 'ETIMEDOUT', SEND_TIMES.pausesMs.length + 1]])
    expect(await troubles()).toEqual([{ about: { report: 'week', way: 'email' }, message: 'The report "week" could not be sent by email to somebody: the mail server does not answer (ETIMEDOUT), after 8 tries. An administrator repairs it on the page Use, and "Send it now" shows whether it arrives.' }])
    expect((await events()).at(-1)).toEqual({ type: 'report.not_sent', report: 'week', person: 'ada', due: MONDAY, status: null, code: 'ETIMEDOUT' })
    mailFails = null
    await goTo('2027-01-11T06:00:00.000Z', one)
    expect([mails.length, await troubles()]).toEqual([1, []])
  })

  test('for one person alone, for ever: the others have theirs, and nobody tries again', async () => {
    const one = sender()
    rule('week', mailTo('operator'))
    await step(one)
    let asked = 0
    mailFails = ({ to }) => (to.startsWith('otto') ? (asked++, new MailRefused('550 otto@acme.test', '550_5_1_1')) : null)
    await goTo(MONDAY, one)
    await later(DAY, one)
    expect([asked, tos()]).toEqual([1, ['olga@acme.test']])
    expect((await sends()).at(-1)).toEqual(['week', 'otto', 'failed', 'refused', 1])
    // an installation without a mail server says it at once too
    const without = sender({ mailer: null })
    await goTo('2027-01-11T06:00:00.000Z', without)
    expect((await sends()).slice(1)).toEqual([['week', 'olga', 'failed', 'no_mail', 1], ['week', 'otto', 'failed', 'no_mail', 1]])
  })

  test('the report cannot be made, or half of the record is still being counted', async () => {
    const one = sender()
    rule('week', mailTo('administrator'))
    await step(one)
    makes = async () => 'counting'
    await goTo(MONDAY, one)
    for (let i = 0; i < 20; i++) await later(SEND_TIMES.countingMs, one)
    // as long as it takes, and no try of it counts
    expect([await sends(), made.length]).toEqual([[['week', 'ada', 'waits', 'counting', 0]], 21])
    makes = async () => {
      throw new Error('a word of a customer')
    }
    await later(SEND_TIMES.countingMs, one)
    expect(await sends()).toEqual([['week', 'ada', 'waits', 'not_made', 1]])
    expect(JSON.stringify(log)).not.toContain('customer')
    makes = async () => report()
    await later(MINUTE, one)
    expect(await sends()).toEqual([['week', 'ada', 'sent', null, 2]])
  })

  test('it was switched off or goes another way while it waited: nobody gets it, and nobody is called', async () => {
    const one = sender()
    rule('off', mailTo('administrator'))
    rule('moved', mailTo('administrator'))
    rule('address', hook())
    rule('gone', hook())
    await step(one)
    mailFails = () => new MailDelayed('mia@acme.test is not here', 'ETIMEDOUT')
    receiver.says = 503
    await goTo(MONDAY, one)
    mailFails = null
    receiver.says = 200
    receiver.got.length = 0
    rule('off', mailTo('administrator'), { on: false })
    rule('moved', hook())
    rule('address', { ...hook(), address: receiver.address('elsewhere') })
    delete rules.gone
    await later(10 * MINUTE, one)
    expect([mails, receiver.got]).toEqual([[], []])
    expect((await sends()).map(([name, , state, code]) => [name, state, code])).toEqual([['address', 'left_out', 'changed'], ['gone', 'left_out', 'changed'], ['moved', 'left_out', 'changed'], ['off', 'left_out', 'changed']])
    expect(await troubles()).toEqual([])
  })

  test('the area waits for its operators after a restore: nothing leaves until somebody opens it', async () => {
    const one = sender()
    rule('week', mailTo('administrator'))
    await step(one)
    await sql`insert into recoveries (area_id, id, why, began_at) values ('finance', 'r1', 'older', ${clock.at})`
    await goTo(MONDAY, one)
    expect([mails.length, await sends()]).toEqual([0, [['week', 'ada', 'waits', null, 0]]])
    await sql`update recoveries set opened_at = ${clock.at}, opened_by = 'ada', look_until = ${clock.at}`
    await later(MINUTE, one)
    expect(mails).toHaveLength(1)
  })

  test('the file is too large for an email or a call: the numbers and the link come without it', async () => {
    const one = sender()
    rule('mail', mailTo('administrator'))
    rule('hook', hook())
    await step(one)
    makes = async ({ to }) => report({ file: file((to.by === 'email' ? MOST_MAIL_BYTES : MOST_CALL_BYTES) + 1) })
    await goTo(MONDAY, one)
    expect(mails[0]!.files).toBeUndefined()
    expect(mails[0]!.text).toContain('Its file is too large for an email. Save it on the page.')
    expect(receiver.got[0]!.body.data).toMatchObject({ csv: null, link: report().route })
  })
})

describe('a program that is killed', () => {
  test('in the middle leaves the rest to another one after a while, with the same numbers', async () => {
    const [first, second] = [sender(), sender()]
    rule('week', mailTo('operator', 'administrator'))
    await step(first)
    clock.at = new Date(MONDAY)
    await first.round('finance')
    // it dies while it makes the report: whoever has taken it does nothing more
    let dies = (): void => {}
    makes = () => new Promise<never>((_, reject) => (dies = () => reject(new Error('gone'))))
    const stop = new AbortController()
    const dead = sender({ store: { ...t.store, inArea: t.store.inArea.bind(t.store) } as never }).send('finance', stop.signal)
    await Bun.sleep(100)
    const ids = ((await sql`select id from use_report_sends where state = 'waits' order by id`) as Array<{ id: string }>).map(({ id }) => id)
    makes = async () => report()
    await later(SEND_TIMES.leaseMs - MINUTE, second)
    expect(mails).toEqual([])
    await later(MINUTE, second)
    expect(mails.map(({ id }) => id).toSorted()).toEqual(ids)
    // the one that was believed dead says that it could not: what was sent stays sent
    dies()
    await dead
    expect((await sends()).filter(([, , state]) => state === 'sent')).toHaveLength(3)
  })

  test('again and again by the same report gives it up in the end', async () => {
    const one = sender()
    rule('week', mailTo('administrator'))
    await step(one)
    clock.at = new Date(MONDAY)
    await one.round('finance')
    for (let i = 0; i <= SEND_TIMES.pausesMs.length + 1; i++) await sql`update use_report_sends set tries = tries + 1, taken_until = null`
    await step(one)
    expect([made, (await sends())[0]]).toEqual([[], ['week', 'ada', 'failed', 'not_made', SEND_TIMES.pausesMs.length + 3]])
  })

  test('is stopped gently: another one goes on at once with what is left', async () => {
    const [first, second] = [sender(), sender()]
    rule('week', mailTo('operator', 'administrator'))
    await step(first)
    clock.at = new Date(MONDAY)
    await first.round('finance')
    const stop = new AbortController()
    mailFails = () => (stop.abort(), null)
    await first.send('finance', stop.signal)
    expect(mails).toHaveLength(1)
    mailFails = null
    await step(second)
    expect(tos()).toEqual(['ada@acme.test', 'olga@acme.test', 'otto@acme.test'])
    // nobody had tried to send the others before
    expect((await sends()).filter(([, , state]) => state === 'sent').map(([, , , , tries]) => tries)).toEqual([1, 1, 1])
  })
})

describe('the call of a program', () => {
  test('is signed with the named secret, and both sign while it changes', async () => {
    const one = sender()
    rule('bi', hook(), { title: 'For the figures', what: { time: 'last_week', by: 'cost_centre', then: 'agent' } })
    await step(one)
    await goTo(MONDAY, one)
    const [got] = receiver.got
    expect(got!.body).toEqual({
      type: 'usage.report', timestamp: MONDAY,
      data: { area: 'finance', report: 'bi', title: 'For the figures', from: '2026-12-28', to: '2027-01-03', by: 'cost_centre', then: 'agent', currency: 'USD', isTest: false, csv: 'x'.repeat(100), link: report().route },
    })
    expect([isSigned(got!, SECRET, clock.at), isSigned(got!, NEWER, clock.at)]).toEqual(['right', 'wrong'])
    keys.bi = [NEWER, SECRET]
    await goTo('2027-01-11T06:00:00.000Z', one)
    expect([isSigned(receiver.got[1]!, SECRET, clock.at), isSigned(receiver.got[1]!, NEWER, clock.at)]).toEqual(['right', 'right'])
    // nobody can read it: tried again, because somebody may bring it back
    keys.bi = null
    await goTo('2027-01-18T06:00:00.000Z', one)
    expect([receiver.got.length, (await sends())[0]]).toEqual([2, ['bi', null, 'waits', 'secret', 1]])
    keys.bi = [SECRET]
    await later(MINUTE, one)
    expect([receiver.got.length, (await sends())[0]]).toEqual([3, ['bi', null, 'sent', null, 2]])
  })

  test('that answers with an error is tried again with the same id, and one that says no is not', async () => {
    const one = sender()
    rule('bi', hook())
    await step(one)
    receiver.says = 503
    await goTo(MONDAY, one)
    receiver.says = 200
    await later(MINUTE, one)
    expect([receiver.got.length, new Set(receiver.got.map(({ id }) => id)).size, (await sends())[0]]).toEqual([2, 1, ['bi', null, 'sent', null, 2]])
    receiver.says = 404
    await goTo('2027-01-11T06:00:00.000Z', one)
    await later(DAY, one)
    expect([receiver.got.length, (await sends())[0]]).toEqual([3, ['bi', null, 'failed', 'answer', 1]])
    const { host } = new URL(receiver.address())
    expect(await troubles()).toEqual([{ about: { report: 'bi', way: `webhook ${host}` }, message: `The report "bi" could not be sent to the address at ${host}: the other side answered 404. An administrator repairs it on the page Use, and "Send it now" shows whether it arrives.` }])
    // a place inside that nobody has allowed any more is never called
    const closed = sender({ sending: { fetch, inside: { insideHosts: [], isOverProxy: () => false }, withinMs: 1_000 } })
    await goTo('2027-01-18T06:00:00.000Z', closed)
    expect([receiver.got.length, (await sends())[0]!.slice(2)]).toEqual([3, ['failed', 'host_inside', 1]])
  })
})

describe('"Send it to me now"', () => {
  test('sends one that nobody has saved, to whoever presses and to nobody else', async () => {
    const one = sender()
    const planned = plannedSchema.parse({ what: { time: 'last_week', by: 'agent' }, each: 'monday', to: mailTo('operator') })
    const person = async (id: string) => (await inFinance((tx) => getPersonInArea(tx, id)))!
    expect(await one.test('finance', planned, { report: 'new', by: await person('ada') })).toEqual({ ok: true, status: null, code: null })
    expect([tos(), mails[0]!.text.includes('You have asked for this one yourself'), await sends(), await inFinance(listUseReportTimes)]).toEqual([['ada@acme.test'], true, [], []])
    expect(await one.test('finance', planned, { report: 'new', by: await person('nils') })).toEqual({ ok: false, status: null, code: 'no_address' })
    expect(await one.test('finance', { ...planned, what: { time: 'last_week', by: 'person' } }, { report: 'new', by: await person('otto') })).toEqual({ ok: false, status: null, code: 'may_not_see' })
    const called = plannedSchema.parse({ what: { time: 'last_week', by: 'agent' }, each: 'monday', to: hook() })
    expect(await one.test('finance', called, { report: 'new', by: await person('ada') })).toEqual({ ok: true, status: 200, code: null })
    expect(receiver.got[0]!.body.data).toMatchObject({ isTest: true, report: 'new' })
    receiver.says = 500
    expect(await one.test('finance', called, { report: 'new', by: await person('ada') })).toEqual({ ok: false, status: 500, code: 'answer' })
    expect((await events()).map(({ type, ok }) => [type, ok])).toEqual([['report.tested', true], ['report.tested', false], ['report.tested', false], ['report.tested', true], ['report.tested', false]])
    // no try of a person stands on Problems: they see at once what is wrong
    expect(await troubles()).toEqual([])
  })
})

test('to whom one went is forgotten after 400 days', async () => {
  const one = sender()
  rule('week', mailTo('administrator'))
  await step(one)
  await goTo(MONDAY, one)
  clock.at = new Date(new Date(MONDAY).getTime() + 399 * DAY)
  expect(await one.clean('finance')).toBe(0)
  clock.at = new Date(clock.at.getTime() + 2 * DAY)
  expect([await one.clean('finance'), await sends()]).toEqual([1, []])
})
