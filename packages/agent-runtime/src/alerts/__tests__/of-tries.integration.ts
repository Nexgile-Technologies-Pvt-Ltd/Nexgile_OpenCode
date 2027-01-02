/** What the operators hear of runs that are tried again (STP-5): one message after the last try, with every try and its reason. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { alertOfCalls, alertOfTries, type AlertDesk, alertSchema } from '../index.ts'
import { AlertsWorld, HOUR, MINUTE } from './world.ts'

let w: AlertsWorld
let desk: AlertDesk
beforeAll(async () => {
  w = await AlertsWorld.open()
})
afterAll(() => w?.close())
beforeEach(async () => {
  await w.clean('2026-12-01T01:00:00.000Z')
  w.rules = { ...alertOfTries({}) }
  desk = w.desk()
})

test('nothing while a try is still to come, and one message after the last one that names all of them. A copy of the program sends none beside it', async () => {
  await w.triesOf('night', w.clock.now(), { state: 'waits', tries: 2 })
  await w.goOn(desk, 20 * MINUTE, 5 * MINUTE)
  expect(w.mails).toEqual([])
  await w.sql`update run_series set state = 'done', next_at = null`
  await w.triesOf('another-night', w.clock.now(), { tries: 3 })
  // the start has no title of its own, so the workflow's counts
  await w.sql`update run_series set setting = setting || '{"called": "Close of the day"}' where state = 'over'`
  w.later(MINUTE)
  await Promise.all([w.step(desk), w.step(w.desk())])
  await w.goOn(desk, 30 * HOUR, 30 * MINUTE)
  expect(w.mails.map(({ to }) => to)).toEqual(['otto@acme.test'])
  const { subject, text } = w.mails[0]!
  expect(subject).toBe('[Finance] "Close of the day" of 2026-12-01 at 01:20 (Europe/Berlin) did not go well, 3 times')
  for (const line of ['01:20: "bank" was away', '01:50: "bank" was away', '02:20: "bank" was away', 'It was the last try.']) expect(text).toContain(line)
  expect(text).not.toContain('when it is over')
  // it stood on the page for a day
  expect((await w.told()).map(({ alert, about, over }) => [alert, about, over?.toISOString().slice(0, 13)])).toEqual([['tries:operators', { run: 'another-night' }, '2026-12-02T01']])
})

test('each try, where the start says so', async () => {
  await w.triesOf('night', w.clock.now(), { state: 'waits', tellsEach: true })
  await w.goOn(desk, 10 * MINUTE)
  expect(w.mails.map(({ subject }) => subject)).toEqual(['[Finance] "refunds.refund" of 2026-12-01 at 02:00 (Europe/Berlin) failed at the first run and is tried again'])
  expect(w.mails[0]!.text).toContain('The next try is at 02:30.')
  await w.sql`update run_series set state = 'over', why = 'last', next_at = null, changed_at = ${w.clock.now()}`
  await w.goOn(desk, 2 * HOUR, 10 * MINUTE)
  expect(w.mails).toHaveLength(2)
})

test('a night in which everything failed is one message too', async () => {
  for (let n = 0; n < 12; n++) await w.triesOf(`night-${n}`, w.clock.now())
  await w.goOn(desk, 3 * HOUR, 10 * MINUTE)
  expect(w.mails.map(({ subject }) => subject)).toEqual(['[Finance] "refunds.refund" of 2026-12-01 at 02:00 (Europe/Berlin) did not go well, and 11 more like this'])
})

test('an alert of the area about tries stands in its place, also when it is switched off', () => {
  const own = alertSchema.parse({ when: { kind: 'tries_over' }, tell: [{ by: 'email', roles: ['administrator'] }], on: false })
  expect(alertOfTries({ mine: own })).toEqual({})
  expect(Object.keys(alertOfTries({ other: alertSchema.parse({ when: { kind: 'model_away' }, forMinutes: 5, tell: [{ by: 'email', roles: ['operator'] }] }) }))).toEqual(['tries:operators'])
})

test('a run that is tried again counts for no alert about failed runs, and does when no try is left', async () => {
  w.rules = { failed: alertSchema.parse({ when: { kind: 'runs_failed', percent: 5, atLeast: 3 }, tell: [{ by: 'email', roles: ['operator'] }] }) }
  for (let n = 0; n < 3; n++) await w.triesOf(`night-${n}`, w.clock.now(), { state: 'waits', tries: 2 })
  await w.goOn(desk, 10 * MINUTE)
  expect(w.mails).toEqual([])
  await w.sql`update run_series set state = 'over', why = 'last', next_at = null`
  await w.goOn(desk, 10 * MINUTE)
  expect(w.mails).toHaveLength(1)
  expect(w.mails[0]!.text).toContain('3 of 3')
})

test('a service that is away for two hours is one message for each schedule that calls it, however often it is called, and one more when it works again', async () => {
  w.rules = { ...alertOfTries({}), ...alertOfCalls({}) }
  for (let n = 0; n < 24; n++) {
    await w.callOf('call._export01', w.clock.now(), { status: n % 2 === 0 ? 503 : null })
    await w.goOn(desk, 5 * MINUTE)
  }
  expect(w.mails.map(({ to, subject }) => [to, subject])).toEqual([['otto@acme.test', '[Finance] The call "Export 1" went wrong 3 times one after the other']])
  expect(w.mails[0]!.text).toContain('HTTP 503')
  await w.callOf('call._export01', w.clock.now())
  await w.goOn(desk, 10 * MINUTE)
  expect(w.mails).toHaveLength(2)
  expect(w.mails[1]!.subject).toContain('Over:')
  // the area says itself who hears of it, or that nobody does
  expect(alertOfCalls({ mine: alertSchema.parse({ when: { kind: 'calls_wrong' }, tell: [{ by: 'email', roles: ['administrator'] }], on: false }) })).toEqual({})
})

test('of a call that goes wrong for weeks it says how often, and since when', async () => {
  const say = async (): Promise<string> => {
    w.rules = alertOfCalls({})
    await w.goOn(desk, 10 * MINUTE)
    return w.mails.at(-1)!.subject
  }
  const now = w.clock.now().getTime()
  await w.callOf('call._export01', new Date(now - 1_501 * 15 * MINUTE))
  for (let n = 1_500; n > 0; n--) await w.callOf('call._export01', new Date(now - n * 15 * MINUTE), { status: 503 })
  expect(await say()).toBe('[Finance] The call "Export 1" went wrong 1,500 times one after the other')
  // nobody counts further back than a month, and it says so
  await w.callOf('call._export02', new Date(now - 60 * 24 * 60 * MINUTE))
  for (let day = 59; day > 0; day--) await w.callOf('call._export02', new Date(now - day * 24 * 60 * MINUTE), { status: 503 })
  expect(await say()).toMatch(/^\[Finance\] The call "Export 2" went wrong at least 3[01] times one after the other$/)
}, 60_000)

test('an alert that waits two days before it tells comes for a call that is made every ten minutes', async () => {
  const now = w.clock.now().getTime()
  for (let n = 280; n > 0; n--) await w.callOf('call._export01', new Date(now - n * 10 * MINUTE), { status: 503 })
  w.rules = { mine: alertSchema.parse({ when: { kind: 'calls_wrong' }, forMinutes: 2 * 24 * 60, tell: [{ by: 'email', roles: ['operator'] }] }) }
  await w.goOn(desk, 5 * MINUTE)
  expect(w.mails).toEqual([])
  for (let n = 0; n < 12; n++) {
    await w.callOf('call._export01', w.clock.now(), { status: 503 })
    await w.goOn(desk, 10 * MINUTE)
  }
  expect(w.mails).toHaveLength(1)
}, 60_000)

test('good calls of schedules do not hide that the runs of agents fail', async () => {
  w.rules = { failed: alertSchema.parse({ when: { kind: 'runs_failed', percent: 5, atLeast: 3 }, tell: [{ by: 'email', roles: ['operator'] }] }) }
  for (let n = 0; n < 60; n++) await w.callOf('call._export01', w.clock.now())
  await w.ended(w.clock.now(), { done: 27, failed: 3 })
  await w.goOn(desk, 10 * MINUTE)
  expect(w.mails[0]!.text).toContain('3 of 30')
})
