/** Alerts with the real tables: who hears of one and how often, by which way, and what happens when a way, a person or a program is gone (OBS-4). */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Budget } from '../../budgets/index.ts'
import { MailDelayed, MailRefused } from '../../people/mail/mailer.ts'
import { isSigned } from '../../programs/testing/index.ts'
import { addAreaEvent } from '../../record/index.ts'
import { tellSecretsToRenew } from '../../secrets/index.ts'
import { sealSecret } from '../../secrets/stored.ts'
import { type EndedRole, giveRole, listAlertMessages, listAreaEvents, listLastAlerts, listToldAlerts, listTroubles, putAlertSecret, putArea, putPerson, takeAlertMessages, takeEveryRole, takeRole } from '../../store/index.ts'
import { ALERT_TIMES, type AlertDesk, alertsOfBudgets, type AlertWay, NOT_SENT, wayKey, writeAlert } from '../index.ts'
import { AlertsWorld, DAY, HOUR, KEYS, MINUTE, SECOND, SECRET } from './world.ts'

let w: AlertsWorld
let desk: AlertDesk
beforeAll(async () => {
  w = await AlertsWorld.open()
})
afterAll(() => w?.close())
beforeEach(async () => {
  // a Tuesday, 9 o'clock in Berlin
  await w.clean('2026-12-01T08:00:00.000Z')
  desk = w.desk()
  before = (await allEvents()).length
})

const troubles = async () => (await w.inFinance((tx) => listTroubles(tx))).map(({ code, about, message }) => ({ code, about, message }))
const allEvents = async () => (await w.inFinance((tx) => listAreaEvents(tx, { limit: 1000 }))).filter(({ type }) => type.startsWith('alert.')).toReversed()
/** Those of this test: nothing in the record goes. */
let before = 0
const events = async () => (await allEvents()).slice(before)
const messages = async () => await w.inFinance(async (tx) => await listAlertMessages(tx, (await listToldAlerts(tx, {})).map(({ id }) => id)))
const hook = (path = 'on-call', more: object = {}) => ({ by: 'webhook', address: w.receiver.address(path), ...more })
const mail = (...roles: string[]) => ({ by: 'email', roles })

/** A connection that does not answer, and an alert about it that tells the webhook. */
async function away({ tell = [hook()], ...more }: { tell?: object[]; againMinutes?: number | null; forMinutes?: number; quiet?: object } = {}): Promise<void> {
  const rule = w.rule('away', { when: { kind: 'connection_away' }, forMinutes: 10, tell, ...more })
  for (const [place, { by }] of rule.tell.entries()) if (by !== 'email') await w.secret('away', place, by === 'webhook' ? SECRET : w.receiver.address(`${by}/T0/key-of-${by}`))
  await w.connection('orders-old', 'away')
}
const back = (name = 'orders-old') => void w.connections.set(name, 'yes')
/** Somebody loses every role. `away`: because they were not here for long. */
const leaves = async (person: string, { away: wasAway = false } = {}): Promise<void> =>
  void (await w.inFinance(async (tx) => {
    for (const { role } of (await takeEveryRole(tx, person)) as EndedRole[]) await addAreaEvent(tx, w.clock, { type: 'role.taken', v: 1, actor: { kind: 'system' }, details: { person, role, ...(wasAway ? { away: true } : { hasLeft: true }) } })
  }))
const comesBack = async (person: string, role: string): Promise<unknown> => await w.inFinance((tx) => giveRole(tx, { personId: person, role, by: 'ann', at: w.clock.now() }))
const openOne = async () => (await w.times()).find(({ openedAt, overAt }) => openedAt !== null && overAt === null)!

describe('one trouble', () => {
  test('of six hours is told once, again after each repeat, and once more when it is over', async () => {
    await away({ againMinutes: 120 })
    await w.goOn(desk, 6 * HOUR)
    back()
    await w.goOn(desk, HOUR)
    expect(w.receiver.got.map(({ body, at }) => [body.type, new Date(at * SECOND).toISOString().slice(11, 16)])).toEqual([['alert.open', '08:11'], ['alert.again', '10:11'], ['alert.again', '12:11'], ['alert.over', '14:06']])
    const [first, second, , last] = w.receiver.got
    const { id } = first!.body.data as { id: string }
    expect(first!.body).toEqual({
      type: 'alert.open', timestamp: '2026-12-01T08:11:00.000Z',
      data: {
        area: 'finance', alert: 'away', id, title: 'The connection "orders-old" does not answer', says: ['You hear of it again after 2 hours, unless somebody takes it.'], facts: { Since: '2026-12-01 at 09:01 (Europe/Berlin)' },
        text: '[Finance] The connection "orders-old" does not answer', link: `https://agents.acme.test/console/areas/finance/alerts/${id}`,
      },
    })
    expect(second!.body.data.says).toEqual(['Nobody has taken it, and it lasts for 2 hours 10 minutes now.', 'You hear of it again after 2 hours, unless somebody takes it.'])
    expect(last!.body.data).toMatchObject({ id, says: ['It lasted 6 hours.'], facts: { Over: '2026-12-01 at 15:01 (Europe/Berlin)' } })
    expect(new Set(w.receiver.got.map((got) => got.id)).size).toBe(4)
    for (const got of w.receiver.got) expect(isSigned(got, SECRET, new Date(got.at * SECOND))).toBe('right')
    expect((await events()).map(({ type, details }) => [type, details.alert])).toEqual([['alert.opened', 'away'], ['alert.over', 'away']])
  })

  test('of a budget is told at once again when nothing is left, also after somebody gave more, and to nobody when it is taken', async () => {
    const DAY_BUDGET = { for: 'area', per: 'day', money: '1.00', atEnd: 'wait' } as const
    const used = (usd: string, limit = '1.00'): void => {
      w.budgets = [{ id: 'area-day', budget: DAY_BUDGET, what: 'money', window: { start: new Date('2026-11-30T23:00:00Z'), end: new Date('2026-12-01T23:00:00Z') }, rolls: false, asksCalls: false, all: { subject: '', used: usd, limit } as never, each: null }]
    }
    const said = (from = 0) => w.receiver.got.slice(from).map(({ body }) => [body.type, body.data.title, (body.data.says as string[])[0]])
    const AT_END = 'New runs wait until 2026-12-02 at 00:00 (Europe/Berlin), or until an administrator gives more.'
    // once each: a repeat would hide what is asked here
    w.rule('budget', { when: { kind: 'budget', percent: 80 }, tell: [hook()], againMinutes: null })
    await w.secret('budget')
    used('0.79')
    await w.goOn(desk, 2 * MINUTE)
    expect(said()).toEqual([])
    used('0.84')
    await w.goOn(desk, 2 * MINUTE)
    used('0.99')
    await w.goOn(desk, 2 * MINUTE)
    expect(said()).toEqual([['alert.open', 'The budget "area-day" is at 84 %', 'When it is used up, new runs wait.']])
    used('1.07')
    await w.goOn(desk, 3 * HOUR)
    expect(said(1)).toEqual([['alert.again', 'The budget "area-day" is used up, at 107 %', AT_END]])
    expect(w.receiver.got[1]!.body.data.id).toBe(w.receiver.got[0]!.body.data.id)
    // an administrator gives more. It is not over at 80 % and more, and nobody hears of that
    used('1.07', '1.30')
    await w.goOn(desk, 10 * MINUTE)
    expect(said(2)).toEqual([])
    used('1.31', '1.30')
    await w.goOn(desk, 10 * MINUTE)
    expect(said(2)).toEqual([['alert.again', 'The budget "area-day" is used up, at 100 %', AT_END]])
    // whoever has taken it knows it
    used('1.31', '1.40')
    await w.goOn(desk, 10 * MINUTE)
    await desk.take('finance', (await openOne()).id, w.person('otto'))
    used('1.41', '1.40')
    await w.goOn(desk, 10 * MINUTE)
    expect(said(3)).toEqual([])
    used('0.01', '9.00')
    await w.goOn(desk, 10 * MINUTE)
    expect(said(3).map(([type]) => type)).toEqual(['alert.over'])
  })

  test('that stands in the budget itself is told once by email when nothing is left, says when there is room, and is over with it', async () => {
    const rolls: Budget = { for: 'area', per: 'any_24_hours', tokens: 500_000, atEnd: 'slow', tell: { roles: ['operator'], people: ['desk@acme.test'] } }
    const closed: Budget = { for: 'package', package: 'refunds', per: 'month', money: '0', atEnd: 'refuse', says: 'Closed until the audit is over' }
    const used = (tokens: string, roomAt: string | null): void => {
      w.rules = alertsOfBudgets({ 'all-day': rolls, closed })
      w.budgets = [{ id: 'all-day', budget: rolls, what: 'tokens', window: { start: w.clock.now(), end: w.clock.now() }, rolls: true, asksCalls: true, all: { subject: '', used: tokens, limit: '500000', roomAt: roomAt && new Date(roomAt) } as never, each: null }]
    }
    used('499999', null)
    expect(Object.keys(w.rules)).toEqual(['limit:all-day'])
    await w.goOn(desk, 10 * MINUTE)
    expect(w.mails).toEqual([])
    used('500000', '2026-12-01T14:10:00Z')
    await w.goOn(desk, 5 * HOUR)
    // everybody once, however long it lasts
    expect(w.mails.map(({ to }) => to).toSorted()).toEqual(['desk@acme.test', w.person('otto').email!])
    expect(w.mails[0]!.text).toContain('The budget "all-day" is used up, at 100 %')
    expect(w.mails[0]!.text).toContain('New runs and questions to models go one at a time until 2026-12-01 at 15:10 (Europe/Berlin), or until an administrator gives more.')
    const told = w.mails.length
    used('490000', null)
    await w.goOn(desk, 10 * MINUTE)
    expect(w.mails).toHaveLength(2 * told)
    expect(w.mails.at(-1)!.text).toContain('It lasted ')
  })

  test('of a budget that is used up at once is told once, and by a new day in quiet times nobody is woken', async () => {
    const budget = (usd: string, day: string) => void (w.budgets = [{ id: 'area-day', budget: { for: 'area', per: 'day', money: '1.00', atEnd: 'refuse' }, what: 'money', window: { start: new Date(`${day}T00:00:00Z`), end: new Date(`${day}T23:00:00Z`) }, rolls: false, asksCalls: false, all: { subject: '', used: usd, limit: '1.00' } as never, each: null }])
    w.rule('budget', { when: { kind: 'budget', percent: 80 }, tell: [hook()], quiet: { from: '10:00', to: '12:00' } })
    await w.secret('budget')
    budget('1.00', '2026-12-01')
    await w.goOn(desk, 30 * MINUTE)
    expect(w.receiver.got.map(({ body }) => [body.type, body.data.title])).toEqual([['alert.open', 'The budget "area-day" is used up, at 100 %']])
    // 09:35 in Berlin: nearly used, told; used up at 10:10, in the quiet time: told after it
    await w.clean('2026-12-01T08:35:00.000Z')
    w.rule('budget', { when: { kind: 'budget', percent: 80 }, tell: [hook()], quiet: { from: '10:00', to: '12:00' } })
    await w.secret('budget')
    budget('0.90', '2026-12-01')
    await w.goOn(desk, 35 * MINUTE)
    budget('1.20', '2026-12-01')
    await w.goOn(desk, 90 * MINUTE)
    expect(w.receiver.said).toEqual(['alert.open'])
    await w.goOn(desk, 30 * MINUTE)
    expect(w.receiver.got.map(({ body, at }) => [body.type, new Date(at * SECOND).toISOString().slice(11, 13)])).toEqual([['alert.open', '08'], ['alert.again', '11']])
  })

  test('reaches its readers within two minutes of its cause', async () => {
    w.rule('failed', { when: { kind: 'runs_failed', percent: 5 }, tell: [hook(), mail('operator')] })
    await w.secret('failed')
    await w.goOn(desk, 5 * MINUTE, 15 * SECOND)
    w.later(SECOND)
    const cause = w.clock.now()
    await w.ended(cause, { done: 10, failed: 3 })
    await w.goOn(desk, 2 * MINUTE, 15 * SECOND)
    expect(w.receiver.said).toEqual(['alert.open'])
    expect(w.receiver.got[0]!.at * SECOND - cause.getTime()).toBeLessThan(2 * MINUTE)
    expect(w.mails.map(({ to, subject }) => [to, subject])).toEqual([['otto@acme.test', '[Finance] 23.1 % of the runs failed within 1 hour']])
    expect(w.mails[0]!.text).toContain('Runs: 3 of 13\nMost of them: refunds.refund\n')
    expect(w.mails[0]!.text).toContain('Look at it, and take it: https://agents.acme.test/console/areas/finance/alerts/')
  })

  test('that comes back is a new one, and has to be gone for longer then', async () => {
    await away({ againMinutes: null, forMinutes: 1 })
    await w.goOn(desk, 5 * MINUTE)
    // gone for ten minutes, there for five, ten times
    for (let turn = 0; turn < 10; turn++) {
      back()
      await w.goOn(desk, 10 * MINUTE)
      w.connections.set('orders-old', 'away')
      await w.goOn(desk, 5 * MINUTE)
    }
    back()
    await w.goOn(desk, HOUR)
    expect(w.receiver.said).toEqual(['alert.open', 'alert.over', 'alert.open', 'alert.over'])
  })

  test('is not one that was seen before the program stood still, and is told when it lasts', async () => {
    await away()
    await w.goOn(desk, 8 * MINUTE)
    // nobody looks for a day
    w.later(DAY)
    await w.step(desk)
    expect(w.receiver.got).toEqual([])
    await w.goOn(desk, 9 * MINUTE)
    expect(w.receiver.got).toEqual([])
    await w.goOn(desk, 2 * MINUTE)
    expect(w.receiver.said).toEqual(['alert.open'])
    // nor is it over because nobody can say anything of it
    w.connections.set('orders-old', 'silent')
    w.later(DAY)
    await w.goOn(desk, 20 * MINUTE)
    expect((await openOne()).fineSince).toBeNull()
  })

  test('of many things is told of each, until there are more than five new ones: then of all together', async () => {
    w.rule('away', { when: { kind: 'connection_away' }, forMinutes: 1, tell: [hook()] })
    await w.secret('away')
    for (const name of ['a', 'b']) await w.connection(name, 'away')
    await w.goOn(desk, 3 * MINUTE)
    expect(w.receiver.got.map(({ body }) => body.data.title).toSorted()).toEqual(['The connection "a" does not answer', 'The connection "b" does not answer'])
    for (let one = 0; one < 40; one++) await w.connection(`net-${String(one).padStart(2, '0')}`, 'away')
    await w.goOn(desk, 10 * MINUTE)
    expect(w.receiver.got.slice(2).map(({ body }) => [body.data.title, body.data.facts])).toEqual([
      ['The connection "net-00" does not answer, and 39 more like this', { 'Among them': 'net-00, net-01, net-02, net-03, net-04', Since: '2026-12-01 at 09:04 (Europe/Berlin)' }]])
    for (const name of w.connections.keys()) back(name)
    await w.goOn(desk, 10 * MINUTE)
    expect(w.receiver.said.slice(3).toSorted()).toEqual(['alert.over', 'alert.over', 'alert.over'])
    expect(await w.times()).toEqual([])
  })
})

describe('two copies of the program', () => {
  test('tell it once, by each way and to each person', async () => {
    const [one, two] = [w.desk(), w.desk()]
    await away({ tell: [hook(), { by: 'teams', name: 'Finance agents' }, mail('operator', 'finance-lead', 'administrator')], againMinutes: 60 })
    for (let minute = 0; minute < 150; minute++) {
      w.later(MINUTE)
      if (minute === 130) back()
      await Promise.all([one, two, one, two].map((copy) => w.step(copy)))
    }
    const hooks = w.receiver.got.filter(({ path }) => path === '/on-call')
    expect(hooks.map(({ body }) => body.type)).toEqual(['alert.open', 'alert.again', 'alert.again', 'alert.over'])
    expect(w.receiver.got.length).toBe(8)
    for (const to of ['otto', 'fia', 'ann']) expect(w.mails.filter((one) => one.to === `${to}@acme.test`).map(({ subject }) => subject.slice(10, 15))).toEqual(['The c', 'Still', 'Still', 'Over:'])
    expect(w.mails.length).toBe(12)
    // each connection was asked once a minute
    expect(w.tested.length).toBe(150)
  })

  test('go on where one was killed: before it sent, and after it sent and before it wrote that down', async () => {
    await away({ forMinutes: 1 })
    await w.goOn(desk, 2 * MINUTE, MINUTE)
    // a third program had taken the message of the end and is gone
    back()
    for (let minute = 0; minute < 6; minute++) {
      w.later(MINUTE)
      await desk.lookAtConnections('finance', new AbortController().signal)
      await desk.round('finance')
    }
    const now = w.clock.now()
    const [taken] = await w.inFinance((tx) => takeAlertMessages(tx, { now, until: new Date(now.getTime() + ALERT_TIMES.leaseMs), mailUntil: now, limit: 10 }))
    expect(taken!.kind).toBe('over')
    expect(await desk.send('finance')).toBe(0)
    w.later(ALERT_TIMES.leaseMs)
    expect(await w.desk().send('finance')).toBe(1)
    expect(w.receiver.got.map(({ body, id }) => [body.type, id])).toEqual([['alert.open', expect.any(String)], ['alert.over', taken!.id]] as never)
    // one whose answer got lost comes with the same number, so that its receiver knows it
    await w.clean('2026-12-02T08:00:00.000Z')
    await away({ forMinutes: 1 })
    const signal = new AbortController()
    w.receiver.says = () => {
      signal.abort()
      return Bun.sleep(50).then(() => 200)
    }
    for (let minute = 0; minute < 2; minute++) {
      w.later(MINUTE)
      await desk.lookAtConnections('finance', new AbortController().signal)
      await desk.round('finance')
    }
    await desk.send('finance', signal.signal)
    w.receiver.says = 200
    w.later(ALERT_TIMES.leaseMs)
    await w.step(w.desk())
    expect(w.receiver.said).toEqual(['alert.open', 'alert.open'])
    expect(w.receiver.got[0]!.id).toBe(w.receiver.got[1]!.id)
  })

  test('that see an older time than another one write nothing down', async () => {
    await away({ forMinutes: 1 })
    await w.goOn(desk, 5 * MINUTE)
    const old = w.clock.at
    const slow = w.desk({ clock: { now: () => old } })
    await w.goOn(desk, 4 * MINUTE)
    back()
    w.later(MINUTE)
    await desk.lookAtConnections('finance', new AbortController().signal)
    // for its clock the trouble is gone since four minutes, and it would soon be over
    await slow.round('finance')
    expect((await openOne()).fineSince).toBeNull()
    await w.goOn(desk, 4 * MINUTE)
    expect(w.receiver.said).toEqual(['alert.open'])
    await w.goOn(desk, 3 * MINUTE)
    expect(w.receiver.said).toEqual(['alert.open', 'alert.over'])
  })
})

describe('a way that does not work', () => {
  test('is tried four times, stands on the page Problems, and the next one is taken', async () => {
    await away({ tell: [hook('gone'), { ...mail('operator'), onlyIfFailed: true }, { by: 'slack', name: '#on-call', onlyIfFailed: true }], forMinutes: 1, againMinutes: 60 })
    w.receiver.says = ({ path }) => (path === '/gone' ? 503 : 200)
    await w.goOn(desk, 2 * MINUTE)
    await w.goOn(desk, 4 * MINUTE, 5 * SECOND)
    expect(w.receiver.got.map(({ at }) => at - w.receiver.got[0]!.at)).toEqual([0, 10, 40, 130])
    expect(new Set(w.receiver.got.map(({ id }) => id)).size).toBe(1)
    expect(w.mails.map(({ to }) => to)).toEqual(['otto@acme.test'])
    const { host } = w.receiver
    expect(await troubles()).toEqual([{
      code: NOT_SENT, about: { alert: 'away', way: `webhook ${host}` },
      message: `The alert "away" could not be sent to its webhook "${host}": the other side answered 503, after 4 tries. The next way of the alert was taken. An administrator repairs the alert, and "Send a test" shows whether it arrives.`,
    }])
    expect((await events()).map(({ type }) => type)).toEqual(['alert.opened', 'alert.not_sent'])
    // it works again at the next telling: the entry goes, and nobody else is told
    w.receiver.says = 200
    await w.goOn(desk, HOUR)
    expect(await troubles()).toEqual([])
    expect(w.receiver.said.slice(4)).toEqual(['alert.again'])
    expect(w.mails.length).toBe(1)
    // whoever was told hears of the end, and only they
    back()
    await w.goOn(desk, 10 * MINUTE)
    expect([w.receiver.said.at(-1), w.mails.map(({ subject }) => subject)]).toEqual(['alert.over', ['[Finance] The connection "orders-old" does not answer', '[Finance] Over: The connection "orders-old" does not answer']])
  })

  test('of which the answer is a clear no is not tried again, and after the last one the administrators get an email', async () => {
    await away({ tell: [{ by: 'slack', name: '#on-call' }, { by: 'teams', name: 'Finance agents', onlyIfFailed: true }], forMinutes: 1 })
    w.receiver.says = ({ path }) => (path.startsWith('/slack') ? 404 : 410)
    await w.goOn(desk, 3 * MINUTE)
    expect(w.receiver.got.map(({ path }) => path)).toEqual(['/slack/T0/key-of-slack', '/teams/T0/key-of-teams'])
    expect(w.mails.map(({ to, subject }) => [to, subject])).toEqual([['ann@acme.test', '[Finance] The connection "orders-old" does not answer']])
    const words = (await troubles()).map(({ message }) => message.split(': ')[1]!.split('. ').slice(0, 2)).toSorted()
    expect(words).toEqual([['the other side answered 404', 'The next way of the alert was taken'], ['the other side answered 410', 'So the administrators of the area were told by email']])
    // the address of a chat is a secret: it stands nowhere
    const all = JSON.stringify([await troubles(), await events(), w.log, await messages(), w.mails])
    expect(all).not.toContain('key-of')
    back()
    await w.goOn(desk, 10 * MINUTE)
    expect(w.mails.map(({ subject }) => subject)).toEqual(['[Finance] The connection "orders-old" does not answer', '[Finance] Over: The connection "orders-old" does not answer'])
    // the chats have heard nothing of it, so nobody tells them that it is over
    expect(w.receiver.got).toHaveLength(2)
  })

  test('without its secret, inside the own network, or that sends us elsewhere is not called', async () => {
    await away({ tell: [hook('a')], forMinutes: 1 })
    await w.sql`delete from alert_secrets`
    await w.goOn(desk, 3 * MINUTE)
    expect(w.receiver.got).toEqual([])
    expect((await troubles())[0]!.message).toContain('its address or its secret is missing')
    // it leads into the own network, and the settings do not allow that
    const strict = w.desk({ sending: { fetch, inside: { insideHosts: [], isOverProxy: () => false }, withinMs: 1_000 } })
    expect(await strict.test('finance', 'x', [w.rules.away!.tell[0]!], { secrets: { [wayKey(w.rules.away!.tell[0]!)]: SECRET }, by: w.person('ann') })).toMatchObject([{ ok: false, code: 'host_inside' }])
    w.receiver.says = () => new Response(null, { status: 307, headers: { location: w.receiver.address('elsewhere') } })
    expect(await desk.test('finance', 'x', [w.rules.away!.tell[0]!], { secrets: { [wayKey(w.rules.away!.tell[0]!)]: SECRET }, by: w.person('ann') })).toMatchObject([{ ok: false, status: 307, code: 'redirect' }])
    expect(w.receiver.got.map(({ path }) => path)).toEqual(['/a'])
  })

  test('does not hold up the others, and a mail server that is away is asked again', async () => {
    await away({ tell: [hook('slow'), mail('operator', 'finance-lead'), { by: 'slack', name: '#on-call' }], forMinutes: 1 })
    w.receiver.says = ({ path }) => (path === '/slow' ? Bun.sleep(1_500).then(() => 200) : 200)
    let down = true
    w.mailFails = () => (down ? new MailDelayed('no connection', 'ECONNREFUSED') : null)
    await w.goOn(desk, 2 * MINUTE)
    expect(w.receiver.got.map(({ path }) => path)).toContain('/slack/T0/key-of-slack')
    down = false
    w.receiver.says = 200
    await w.goOn(desk, MINUTE, 5 * SECOND)
    expect(w.mails.map(({ to }) => to).toSorted()).toEqual(['fia@acme.test', 'otto@acme.test'])
    expect((await messages()).map(({ by, state, tries }) => [by, state, tries]).toSorted()).toEqual([['email', 'sent', 2], ['email', 'sent', 2], ['slack', 'sent', 1], ['webhook', 'sent', 2]])
    expect(await troubles()).toEqual([])
  })

  test('for one of its readers does not call the administrators when another one has it', async () => {
    await away({ tell: [mail('operator', 'finance-lead')], forMinutes: 1 })
    w.mailFails = ({ to }) => (to === 'fia@acme.test' ? new MailRefused('no', '550') : null)
    await w.goOn(desk, 3 * MINUTE)
    expect(w.mails.map(({ to }) => to)).toEqual(['otto@acme.test'])
    expect((await troubles())[0]!.message).toBe('The alert "away" could not be sent by email: the mail server does not take this address. Others were told, or are still being told. An administrator repairs the alert, and "Send a test" shows whether it arrives.')
  })

  test('is said also where there is no mail server, or nobody with an address', async () => {
    await away({ tell: [mail('legal')], forMinutes: 1 })
    await w.goOn(desk, 3 * MINUTE)
    expect((await troubles()).map(({ message }) => message.split('. ')[0])).toEqual(['The alert "away" could not be sent by email: nobody whom it names has an email address here'])
    expect(w.mails.map(({ to }) => to)).toEqual(['ann@acme.test'])
    await w.clean('2026-12-02T08:00:00.000Z')
    const silent = w.desk({ mailer: null })
    await away({ tell: [mail('operator'), { ...hook(), onlyIfFailed: true }], forMinutes: 1 })
    await w.goOn(silent, 3 * MINUTE)
    expect((await troubles()).map(({ message }) => message.split('. ').slice(0, 2))).toEqual([['The alert "away" could not be sent by email: this installation has no mail server', 'The next way of the alert was taken']])
    expect(w.receiver.said).toEqual(['alert.open'])
  })
})

describe('an alert that somebody changes while it is open', () => {
  test('tells a new way at once, and the old ones nothing twice', async () => {
    await away({ forMinutes: 1 })
    await w.goOn(desk, 10 * MINUTE)
    w.rule('away', { ...writeAlert(w.rules.away!), tell: [hook(), mail('operator')] })
    await w.goOn(desk, 10 * MINUTE)
    expect([w.receiver.said, w.mails.map(({ subject }) => subject)]).toEqual([['alert.open'], ['[Finance] The connection "orders-old" does not answer']])
    // the webhook goes: it hears nothing any more, also not of the end
    w.rule('away', { ...writeAlert(w.rules.away!), tell: [mail('operator')], againMinutes: 15 })
    await w.goOn(desk, 20 * MINUTE)
    back()
    await w.goOn(desk, 10 * MINUTE)
    expect(w.receiver.said).toEqual(['alert.open'])
    expect(w.mails.map(({ subject }) => subject.slice(10, 16))).toEqual(['The co', 'Still:', 'Over: '])
  })

  test('with another limit is over when the new one has no cause', async () => {
    w.rule('slow', { when: { kind: 'run_slow', seconds: 30 }, tell: [mail('operator')] })
    await w.over(await w.begun(w.clock.now()), w.clock.now(), 60_000)
    await w.goOn(desk, 5 * MINUTE)
    w.rule('slow', { when: { kind: 'run_slow', seconds: 90 }, tell: [mail('operator')] })
    await w.goOn(desk, 10 * MINUTE)
    // the end names what was asked when it began, and not what is asked now
    expect(w.mails.map(({ subject }) => subject)).toEqual(['[Finance] A run of "refunds.refund" takes longer than 30 seconds', '[Finance] Over: A run of "refunds.refund" takes longer than 30 seconds'])
  })

  test('says when it was switched off or removed, and an area without alerts does nothing', async () => {
    await away({ forMinutes: 1 })
    await w.goOn(desk, 5 * MINUTE)
    w.rule('away', { ...writeAlert(w.rules.away!), on: false })
    await w.goOn(desk, 5 * MINUTE)
    w.rule('away', { ...writeAlert(w.rules.away!), on: true })
    await w.goOn(desk, 5 * MINUTE)
    delete w.rules.away
    await w.goOn(desk, 5 * MINUTE)
    // its way is gone with it: nobody has the secret any more to sign with, and the page says that it is over
    expect(w.receiver.got.map(({ body }) => [body.type, (body.data.says as string[])[0]])).toEqual([
      ['alert.open', 'You hear of it again after 4 hours, unless somebody takes it.'], ['alert.over', 'The alert was switched off while it lasted.'], ['alert.open', 'You hear of it again after 4 hours, unless somebody takes it.']])
    expect((await w.inFinance((tx) => listToldAlerts(tx, {}))).map(({ overWhy }) => overWhy)).toEqual(['removed', 'off'])
    await w.sql`delete from alert_secrets`
    expect(await desk.round('finance')).toBe(false)
    expect(await desk.round('sales')).toBe(false)
  })
})

describe('quiet times', () => {
  const quiet = { from: '22:00', to: '07:00' }
  const at = (text: string) => void (w.clock.at = new Date(text))

  test('over midnight hold back what still lasts in the morning, and forget the rest', async () => {
    await away({ quiet, forMinutes: 1, againMinutes: 60 })
    at('2026-12-01T21:30:00.000Z')
    await w.goOn(desk, 2 * HOUR, 5 * MINUTE)
    back()
    await w.goOn(desk, HOUR, 5 * MINUTE)
    w.connections.set('orders-old', 'away')
    await w.goOn(desk, 2 * HOUR, 5 * MINUTE)
    expect(w.receiver.got).toEqual([])
    at('2026-12-02T05:50:00.000Z')
    await w.goOn(desk, 40 * MINUTE)
    // seven o'clock in Berlin
    expect(w.receiver.got.map(({ body, at: sent }) => [body.type, new Date(sent * SECOND).toISOString()])).toEqual([['alert.open', '2026-12-02T06:00:00.000Z']])
    // what was over in the night is on the page, and nobody was told
    expect((await w.inFinance((tx) => listToldAlerts(tx, {}))).map(({ overWhy, messages: its }) => [overWhy, its.length])).toEqual([[null, 1], ['fine', 0]])
  })

  test('hold back the end too, and a repeat', async () => {
    await away({ quiet, forMinutes: 1, againMinutes: 60 })
    at('2026-12-01T20:30:00.000Z')
    await w.goOn(desk, 3 * HOUR, 5 * MINUTE)
    back()
    await w.goOn(desk, HOUR, 5 * MINUTE)
    expect(w.receiver.said).toEqual(['alert.open'])
    at('2026-12-02T05:50:00.000Z')
    await w.goOn(desk, 40 * MINUTE)
    expect(w.receiver.got.map(({ body, at: sent }) => [body.type, new Date(sent * SECOND).toISOString()]).slice(1)).toEqual([['alert.over', '2026-12-02T06:00:00.000Z']])
    expect((w.receiver.got[1]!.body.data.says as string[])[0]).toBe('It lasted 3 hours.')
  })
})

describe('whoever takes it', () => {
  test('stops the repeats for all, is shown, and the end is told', async () => {
    await away({ forMinutes: 1, againMinutes: 60 })
    await w.goOn(desk, 70 * MINUTE)
    const { id } = await openOne()
    expect(await desk.take('sales', id, w.person('otto'))).toBeNull()
    const [first, second] = await Promise.all([desk.take('finance', id, w.person('otto')), desk.take('finance', id, w.person('fia'))])
    expect([first!.isNew, second!.isNew].toSorted()).toEqual([false, true])
    expect(first!.by).toBe(second!.by)
    await w.goOn(desk, 5 * HOUR, 5 * MINUTE)
    expect(w.receiver.said).toEqual(['alert.open', 'alert.again'])
    const last = (await w.inFinance(listLastAlerts)).get('away')!
    expect([last.last.takenBy, last.now.length]).toEqual([first!.by, 1])
    // gives it back: the next repeat is told
    expect(await desk.giveBack('finance', id, w.person('ann'))).toBe(true)
    expect(await desk.giveBack('finance', id, w.person('ann'))).toBe(false)
    await w.goOn(desk, 2 * MINUTE)
    expect(w.receiver.said).toEqual(['alert.open', 'alert.again', 'alert.again'])
    expect(await desk.take('finance', id, w.person('fia'))).toEqual({ by: 'fia', isNew: true })
    back()
    await w.goOn(desk, 10 * MINUTE)
    expect(w.receiver.said.at(-1)).toBe('alert.over')
    expect(await desk.take('finance', id, w.person('otto'))).toBeNull()
    expect(await desk.giveBack('finance', id, w.person('otto'))).toBe(false)
    expect((await events()).filter(({ type }) => type === 'alert.taken' || type === 'alert.given_back').map(({ type, actor }) => [type, actor])).toEqual([
      ['alert.taken', { kind: 'person', id: first!.by }], ['alert.given_back', { kind: 'person', id: 'ann' }], ['alert.taken', { kind: 'person', id: 'fia' }]] as never)
  })
})

describe('whoever has taken it and leaves', () => {
  for (const againMinutes of [60, null]) {
    test(`has given it back: it is told again at once${againMinutes === null ? ', also when it is told only once' : ''}, and the record says so`, async () => {
      await away({ forMinutes: 1, againMinutes })
      await w.goOn(desk, 5 * MINUTE)
      const { id } = await openOne()
      expect(await desk.take('finance', id, w.person('otto'))).toEqual({ by: 'otto', isNew: true })
      await w.goOn(desk, 30 * MINUTE)
      expect(w.receiver.said).toEqual(['alert.open'])
      try {
        await leaves('otto')
        await w.goOn(desk, 2 * MINUTE)
        expect(w.receiver.said).toEqual(['alert.open', 'alert.again'])
        expect((await openOne()).takenBy).toBeNull()
        expect((await events()).filter(({ type }) => type === 'alert.given_back').map(({ actor, details }) => [actor, details])).toEqual([[{ kind: 'system' }, { id, takenBy: 'otto', hasLeft: true }]] as never)
        // from here on it goes as with every other one
        await w.goOn(desk, 70 * MINUTE, 5 * MINUTE)
        expect(w.receiver.said).toEqual(['alert.open', 'alert.again', ...(againMinutes === null ? [] : ['alert.again'])])
        expect(await desk.take('finance', id, w.person('fia'))).toEqual({ by: 'fia', isNew: true })
      } finally {
        await comesBack('otto', 'operator')
      }
    })
  }

  test('in quiet times: it is told when they are over', async () => {
    await away({ forMinutes: 1, quiet: { from: '09:30', to: '11:00' } })
    await w.goOn(desk, 5 * MINUTE)
    const { id } = await openOne()
    await desk.take('finance', id, w.person('otto'))
    await w.goOn(desk, 30 * MINUTE)
    try {
      await leaves('otto')
      await w.goOn(desk, 30 * MINUTE)
      expect([w.receiver.said, (await openOne()).takenBy]).toEqual([['alert.open'], 'otto'])
      await w.goOn(desk, 60 * MINUTE)
      expect([w.receiver.said, (await openOne()).takenBy]).toEqual([['alert.open', 'alert.again'], null])
    } finally {
      await comesBack('otto', 'operator')
    }
  })
})

describe('an email', () => {
  test('to an address is not sent once somebody has left who reads there', async () => {
    const people = { by: 'email', people: ['otto@acme.test', 'fia@acme.test', 'desk@acme.test'] }
    await away({ tell: [people], forMinutes: 1 })
    try {
      await leaves('otto')
      // whoever was not here for long lost the roles of their groups, and reads their emails as before
      await leaves('fia', { away: true })
      await w.goOn(desk, 3 * MINUTE)
      expect(w.mails.map(({ to }) => to).toSorted()).toEqual(['desk@acme.test', 'fia@acme.test'])
    } finally {
      await comesBack('otto', 'operator')
      await comesBack('fia', 'finance-lead')
    }
  })

  test('reaches the new colleague who has the address of somebody who has left, and is theirs alone', async () => {
    await leaves('otto')
    await w.t.store.asAdministrator((tx) => putPerson(tx, { id: 'next-otto', issuer: 'https://id.example.com', subject: 'next-otto', email: 'otto@acme.test', name: 'Otto', at: new Date(w.clock.now().getTime() + 1) }))
    try {
      // without a role here they read it as anybody with an address does
      await away({ tell: [{ by: 'email', people: ['otto@acme.test'] }], forMinutes: 1 })
      await w.goOn(desk, 3 * MINUTE)
      expect(w.mails.splice(0).map(({ to }) => to)).toEqual(['otto@acme.test'])
      // the account of the one before has the role still: nobody has said that they left
      await comesBack('otto', 'operator')
      await away({ tell: [{ by: 'email', roles: ['operator'] }], forMinutes: 1 })
      await w.goOn(desk, 3 * MINUTE)
      expect(w.mails.filter(({ to }) => to === 'otto@acme.test')).toEqual([])
    } finally {
      await w.sql`delete from people where id = 'next-otto'`
      await comesBack('otto', 'operator')
    }
  })

  test('goes to the roles, the owner of the agent, the group of the approval and to addresses, once to each', async () => {
    w.rule('waits', { when: { kind: 'approval_waits' }, forMinutes: 60, tell: [{ by: 'email', group: true, roles: ['operator'], people: ['Otto@acme.test', 'desk@acme.test'] }] })
    w.rule('ends', { when: { kind: 'ends_soon', days: 14 }, tell: [{ by: 'email', owner: true }], againMinutes: null })
    await w.approval('one', w.clock.now())
    await w.lastDay('2026-12-10')
    await w.goOn(desk, 62 * MINUTE)
    expect(w.mails.filter(({ subject }) => subject.includes('approval')).map(({ to }) => to).toSorted()).toEqual(['desk@acme.test', 'fia@acme.test', 'otto@acme.test'])
    expect(w.mails.filter(({ subject }) => subject.includes('ends on')).map(({ to, subject }) => [to, subject])).toEqual([['sam@acme.test', '[Finance] The time of the agent "clerk" of "refunds" ends on 2026-12-11']])
    expect(w.mails.find(({ to }) => to === 'desk@acme.test')!.subject).toBe('[Finance] 1 approval for "finance-lead" waits, the first one for 1 hour')
  })

  test('about a named secret goes 30, 7 and 1 days before to the role that looks after it, once each, whatever the alert says of other things', async () => {
    w.rule('ends', { when: { kind: 'ends_soon', days: 2 }, tell: [{ by: 'email', owner: true }], againMinutes: null })
    let renewBy = '2026-12-31'
    const day = async (days: number) => {
      w.later(days * 24 * 60 * MINUTE)
      await tellSecretsToRenew({ store: w.t.store, clock: w.clock, settingsOf: () => ({ 'shop-key': { place: 'stored', owner: 'finance-lead', renewBy } }) }, 'finance')
      await w.goOn(desk, 2 * MINUTE)
      return w.mails.splice(0).map(({ to, subject }) => [to, subject])
    }
    const mail = [['fia@acme.test', '[Finance] The time of the secret "shop-key" ends on 2026-12-31']]
    // it begins on the 1st of December
    expect([await day(0), await day(1), await day(21), await day(2), await day(5), await day(1)]).toEqual([mail, [], [], mail, mail, []])
    renewBy = '2027-12-31'
    expect(await day(0)).toEqual([])
    // it was renewed: whoever was told hears that once, and not at each step before
    await w.goOn(desk, HOUR)
    expect(w.mails.map(({ to, subject }) => [to, subject])).toEqual([['fia@acme.test', '[Finance] Over: The time of the secret "shop-key" ends on 2026-12-31']])
    expect((await w.told()).filter(({ alert, over }) => alert === 'ends' && over === null)).toEqual([])
  })

  test('to somebody who has lost their access meanwhile is not sent', async () => {
    await away({ tell: [mail('operator', 'finance-lead')], forMinutes: 1 })
    for (let minute = 0; minute < 2; minute++) {
      w.later(MINUTE)
      await desk.lookAtConnections('finance', new AbortController().signal)
      await desk.round('finance')
    }
    await w.inFinance((tx) => takeRole(tx, { personId: 'otto', role: 'operator' }))
    await desk.send('finance')
    expect(w.mails.map(({ to }) => to)).toEqual(['fia@acme.test'])
    await w.inFinance((tx) => giveRole(tx, { personId: 'otto', role: 'operator', by: 'ann', at: w.clock.now() }))
  })
})

describe('a test', () => {
  test('of an area that is there for tests names the area so, by every way', async () => {
    const area = { id: 'finance', name: 'Finance', timeZone: 'Europe/Berlin', at: w.clock.now() }
    await w.t.store.asAdministrator((tx) => putArea(tx, { ...area, settings: { forTests: true } }))
    try {
      await away({ tell: [hook(), { by: 'teams', name: 'Finance agents' }, { by: 'slack', name: '#on-call' }, mail('finance-lead')] })
      await desk.test('finance', 'away', w.rules.away!.tell as AlertWay[], { secrets: {}, by: w.person('ann') })
      expect(w.mails.map(({ subject }) => subject)).toEqual(['[Finance (test area)] Test: This is a test, and nothing is wrong'])
      expect(w.mails[0]!.text).toContain('\nArea: Finance (test area)\n')
      for (const { body } of w.receiver.got) expect(JSON.stringify(body)).toContain('Finance (test area)')
      expect(w.receiver.got).toHaveLength(3)
    } finally {
      await w.t.store.asAdministrator((tx) => putArea(tx, area))
    }
  })

  test('goes by every way, by email only to whoever presses, and leaves an entry in the record', async () => {
    const tell = (await (async () => {
      await away({ tell: [hook(), { by: 'teams', name: 'Finance agents' }, { by: 'slack', name: '#on-call' }, mail('finance-lead')] })
      return w.rules.away!.tell
    })()) as AlertWay[]
    const tested = await desk.test('finance', 'away', tell, { secrets: {}, by: w.person('ann') })
    expect(tested.map(({ ok }) => ok)).toEqual([true, true, true, true])
    expect(w.mails.map(({ to, subject }) => [to, subject])).toEqual([['ann@acme.test', '[Finance] Test: This is a test, and nothing is wrong']])
    expect(w.receiver.got.map(({ path }) => path).toSorted()).toEqual(['/on-call', '/slack/T0/key-of-slack', '/teams/T0/key-of-teams'])
    expect(w.receiver.got.find(({ path }) => path === '/on-call')!.body.type).toBe('alert.test')
    // what was typed is tried before it is kept
    const typed = await desk.test('finance', 'new', [tell[1]!], { secrets: { [wayKey(tell[1]!)]: w.receiver.address('teams/other') }, by: w.person('finn') })
    expect([typed[0]!.ok, w.receiver.got.at(-1)!.path]).toEqual([true, '/teams/other'])
    expect(await desk.test('finance', 'new', [tell[1]!, tell[3]!], { secrets: {}, by: w.person('finn') })).toMatchObject([{ ok: false, code: 'no_secret' }, { ok: false, code: 'no_address' }])
    expect((await events()).map(({ type, actor }) => [type, actor])).toEqual([['alert.tested', { kind: 'person', id: 'ann' }], ['alert.tested', { kind: 'person', id: 'finn' }], ['alert.tested', { kind: 'person', id: 'finn' }]] as never)
    expect(await w.times()).toEqual([])
  })
})

describe('its secrets', () => {
  test('sign with the new and the old one until the day of the old one is over', async () => {
    await away({ forMinutes: 1, againMinutes: 60 })
    const way = wayKey(w.rules.away!.tell[0]!)
    const next = `whsec_${Buffer.from('another secret of the tests, long').toString('base64')}`
    const oldUntil = new Date(w.clock.at.getTime() + DAY)
    await w.inFinance((tx) => putAlertSecret(tx, { alert: 'away', way, number: 2, sealed: sealSecret(KEYS, ['alert', 'finance', 'away', way, '2'], next), by: 'ann', at: w.clock.now(), oldUntil }))
    await w.goOn(desk, 2 * MINUTE)
    const [first] = w.receiver.got
    expect([SECRET, next].map((secret) => isSigned(first!, secret, w.clock.now()))).toEqual(['right', 'right'])
    w.later(DAY)
    await w.goOn(desk, 2 * MINUTE)
    expect([SECRET, next].map((secret) => isSigned(w.receiver.got.at(-1)!, secret, w.clock.now()))).toEqual([expect.not.stringMatching(/^right$/), 'right'] as never)
    // the one of before goes at the next cleaning
    await desk.clean('finance')
    expect((await w.sql`select number from alert_secrets`).map((row: { number: number }) => row.number)).toEqual([2])
  })
})

test('what is over for ninety days goes, and the newest of a page come first', async () => {
  await away({ forMinutes: 1 })
  await w.goOn(desk, 5 * MINUTE)
  back()
  await w.goOn(desk, 10 * MINUTE)
  w.later(89 * DAY)
  expect(await desk.clean('finance')).toBe(0)
  w.connections.set('orders-old', 'away')
  await w.goOn(desk, 5 * MINUTE)
  const all = await w.inFinance((tx) => listToldAlerts(tx, { limit: 1 }))
  expect(all.map(({ overAt }) => overAt)).toEqual([null])
  expect((await w.inFinance((tx) => listToldAlerts(tx, { before: { at: all[0]!.openedAt!, id: all[0]!.id } }))).length).toBe(1)
  expect((await w.inFinance((tx) => listToldAlerts(tx, { search: 'ORDERS' }))).length).toBe(2)
  expect((await w.inFinance((tx) => listToldAlerts(tx, { search: '%' }))).length).toBe(0)
  w.later(2 * DAY)
  expect(await desk.clean('finance')).toBe(1)
  expect((await w.inFinance((tx) => listToldAlerts(tx, {}))).length).toBe(1)
})
