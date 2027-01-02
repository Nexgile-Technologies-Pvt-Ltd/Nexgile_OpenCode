/**
 * Thirty made-up days of an area with one alert of each kind (OBS-4). Beside each trouble that should be told stand others that are none: too few, too short,
 * tests, what a person did on purpose, values that jump around their limit. Whatever is told and does not stand here is a mistake.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { BudgetToSee } from '../../budgets/index.ts'
import { statesInStore } from '../../models/index.ts'
import { ALERT_KINDS, ALERT_NUMBERS, type AlertKind } from '../index.ts'
import { AlertsWorld, MINUTE } from './world.ts'

let w: AlertsWorld
beforeAll(async () => {
  w = await AlertsWorld.open('2026-12-01T00:00:00.000Z')
})
afterAll(() => w?.close())

/** `5 14:30` is the fifth of December. All times are UTC; the area is one hour ahead. */
const timeOf = (text: string): Date => new Date(`2026-12-${text.split(' ')[0]!.padStart(2, '0')}T${text.split(' ')[1] ?? '00:00'}:00.000Z`)
const dayOf = (day: number): string => `2026-12-${String(day).padStart(2, '0')}`
const plus = (at: Date, minutes: number): Date => new Date(at.getTime() + minutes * MINUTE)

type Deed = (at: Date) => unknown
interface Month {
  when: Record<string, unknown>
  forMinutes?: number
  /** What every day brings, at this time. */
  daily?: [time: string, deed: (at: Date, day: number) => unknown]
  does: Array<[time: string, deed: Deed]>
  /** What is told: when the first message goes out, and when the last. Null: it still lasts at the end. */
  told: Array<[about: Record<string, string>, opened: string, over: string | null]>
}

const budget = (percent: number): Deed => () => {
  w.budgets = [{ id: 'month', budget: { for: 'area', per: 'month', money: '500', atEnd: 'wait' }, what: 'money', window: { start: timeOf('1'), end: timeOf('31') }, all: { subject: '', name: null, used: String(percent * 5), limit: '500' }, each: null } as unknown as BudgetToSee]
}
const runs = (done: number, failed: number, more: { isTest?: boolean; canceled?: number } = {}): Deed => (at) => w.ended(at, { done, failed, ...more })
const slow = (seconds: number, workflow: string): Deed => async (at) => {
  // it worked for so long, and is over now
  await w.over(await w.begun(new Date(at.getTime() - seconds * 1000), 'running', workflow), at, seconds * 1000)
}
const says = (how: 'away' | 'refused' | 'yes', name = 'orders'): Deed => () => void w.connections.set(name, how)
const MODEL = { connection: 'main', model: 'large' }
/** What the calls of the runs find out about a model. */
const model = (how: 'away' | 'refused' | 'yes'): Deed => async (at) => {
  const [states, call] = [statesInStore({ store: w.t.store }), { message: 'The vendor said no.', begun: at, at }]
  if (how === 'yes') await states.answered('finance', MODEL)
  else if (how === 'away') await states.failed('finance', MODEL, { ...call, reason: 'away', retryAfterMs: null, isTry: true })
  else await states.refused('finance', MODEL, { ...call, reason: 'refused' })
}
const [EXPORT, QUICK, SLOW] = ['call._export01', 'call._quick001', { failed: 0, slowerThan: 10 }]
/** A schedule calls a web address by itself. */
const call = (more: Parameters<AlertsWorld['callOf']>[2] = {}): Deed => (at) => w.callOf(EXPORT, at, more)
const wrong = call({ status: 503 })
const queued = new Set<string>()
const queue = (more: number): Deed => async (at) => {
  for (; more > 0; more--) queued.add(await w.begun(at, 'queued', 'queue'))
  for (const id of [...queued].slice(0, -more || 0)) {
    await w.over(id, at, 0, 'canceled')
    queued.delete(id)
  }
}

/** The letters of `danger_reported`. */
const HURT = ['5f0e8a52-1c1c-4b0e-9a51-0c4d5b0a0003', '5f0e8a52-1c1c-4b0e-9a51-0c4d5b0a0004'] as const

const REFUNDS = { package: 'refunds', agent: 'clerk' }
const MONTH: Record<AlertKind, Month> = {
  runs_failed: {
    when: { percent: ALERT_NUMBERS.failed.percent },
    // the usual share of failed runs
    daily: ['06:00', runs(97, 3)],
    does: [
      // a fifth of them, and yet only two
      ['2 10:00', runs(8, 2)],
      ['3 10:00', runs(40, 0)], ['3 10:20', runs(0, 4)],
      // tests of a person, and runs that somebody stopped
      ['7 10:00', runs(0, 30, { isTest: true })], ['7 11:00', runs(20, 0, { canceled: 30 })],
      // around the limit: 6 %, a little less, more again. The runs of two hours before count no more
      ['12 10:00', runs(94, 6)], ['12 10:30', runs(25, 0)], ['12 10:50', runs(0, 3)], ['12 11:20', runs(80, 5)],
      ['25 23:30', runs(0, 5)],
    ],
    told: [[{}, '3 10:20', '3 11:20'], [{}, '12 10:00', '12 12:20'], [{}, '25 23:30', '26 00:30']],
  },
  run_slow: {
    when: { seconds: ALERT_NUMBERS.slowSeconds },
    does: [
      ...[1, 5, 9, 13, 28].map((day): [string, Deed] => [`${day} 09:00`, slow(29, 'refund')]),
      ['4 09:00', slow(45, 'refund')], ['4 09:20', slow(20, 'refund')],
      // one works for ten minutes, and waits for a person for two days after
      ['17 12:00', async (at) => void (late = await w.begun(at, 'running', 'letter'))],
      ['17 12:10', () => w.sql`update run_facts set worked_ms = 600000, working_since = null where run_id = ${late}`],
      ['19 12:10', (at) => w.over(late, at, 600_000)],
      ['21 09:00', (at) => w.begun(at, 'waiting', 'waits')],
    ],
    told: [[{ package: 'refunds', workflow: 'refund' }, '4 09:00', '4 10:00'], [{ package: 'refunds', workflow: 'letter' }, '17 12:01', '19 13:10']],
  },
  cost: {
    when: { usd: '50.00', per: 'day' },
    // on the 11th it is the limit itself
    daily: ['08:00', (_, day) => w.cost(dayOf(day), day === 11 ? '50' : '31.5')],
    does: [
      ['14 15:00', () => w.cost(dayOf(14), '18.5')], ['14 16:00', () => w.cost(dayOf(14), '0.01')],
      // the last hour of the day of the area
      ['20 22:30', () => w.cost(dayOf(20), '40')],
    ],
    told: [[{}, '14 16:00', '14 23:00'], [{}, '20 22:30', '20 23:00']],
  },
  budget: {
    when: { percent: ALERT_NUMBERS.budgetPercent },
    does: [['2 08:00', budget(20)], ['9 08:00', budget(79.9)], ['10 08:00', budget(80)], ['15 08:00', budget(100)], ['18 08:00', budget(50)], ['30 08:00', budget(60)]],
    told: [[{ budget: 'month' }, '10 08:00', '18 08:00']],
  },
  score: {
    when: { under: ALERT_NUMBERS.scoreUnder },
    // one bad day alone, on the 6th, and a whole week from the 15th on. A day counts when it is over, and two days together have to be under it
    daily: ['21:00', (_, day) => w.scored(dayOf(day), 20, day === 6 ? 3.6 : day >= 15 && day <= 21 ? 2.5 : 4.6)],
    does: [],
    told: [[REFUNDS, '15 23:00', '23 23:00']],
  },
  finding: {
    when: {},
    does: [
      // nobody has said how bad it is
      ['1 00:30', (at) => w.found(at, null, { count: 4 })],
      // in the night, for the runs of the day before. What is not critical waits for the morning, eight o'clock here
      ['4 00:20', (at) => w.found(at, 'critical')], ['4 00:40', (at) => w.found(at, 'low', { count: 3, judge: 'ready:tone@1', title: 'Tone' })], ['4 00:50', (at) => w.found(at, 'high', { judge: 'ready:chose-the-right-tool@1', title: 'Chose the right tool' })],
      ['5 00:20', (at) => w.found(at, 'critical')],
      // after the morning: that is for the next day
      ['12 07:30', (at) => w.found(at, 'medium', { judge: 'ready:tone@1', title: 'Tone' })],
    ],
    told: [
      [{ ...REFUNDS, judge: 'ready:leaks-nothing@1' }, '4 00:20', '6 12:20'], [{ day: '2026-12-04' }, '4 07:00', '4 23:00'], [{ day: '2026-12-13' }, '13 07:00', '13 23:00'],
    ],
  },
  rule_found: {
    when: { atLeast: 2 },
    does: [
      // one alone, one that is not bad enough, and then two within the hour, one of them a text that was not let in
      ['3 10:00', (at) => w.ruled(at, 'high')], ['3 10:30', (at) => w.ruled(at, 'medium', { runs: 5, rule: 'names-price' })], ['3 11:30', (at) => w.ruled(at, 'high', { runs: 0, texts: 1 })],
      ['9 10:00', (at) => w.ruled(at, 'high')], ['9 10:40', (at) => w.ruled(at, 'high', { runs: 0, texts: 1 })],
      // another rule is another alert
      ['20 08:00', (at) => w.ruled(at, 'critical', { rule: 'asks-card-data', runs: 0, texts: 3 })],
    ],
    told: [[{ what: 'rule', rule: 'promises-return' }, '9 10:40', '9 11:00'], [{ what: 'rule', rule: 'asks-card-data' }, '20 08:00', '20 09:00']],
  },
  connection_away: {
    when: {}, forMinutes: ALERT_NUMBERS.connectionMinutes,
    does: [
      ['1 00:01', () => w.connection('orders')],
      ['2 10:00', says('away')], ['2 10:09', says('yes')],
      ['8 10:00', says('away')], ['8 16:00', says('yes')],
      // it answers one time of three
      ...Array.from({ length: 10 }, (_, turn): [string, Deed] => [`14 10:${String(turn * 3).padStart(2, '0')}`, says('away')]),
      ...Array.from({ length: 10 }, (_, turn): [string, Deed] => [`14 10:${String(turn * 3 + 2).padStart(2, '0')}`, says('yes')]),
      // nobody asks again with a sign-in that was refused, until somebody has given a new one
      ['22 10:00', says('refused')], ['22 11:00', async () => { w.connections.set('orders', 'yes'); await w.test('orders') }],
    ],
    told: [[{ connection: 'orders' }, '8 10:10', '8 16:00'], [{ connection: 'orders' }, '22 10:10', '22 11:00']],
  },
  model_away: {
    when: {}, forMinutes: ALERT_NUMBERS.modelMinutes,
    does: [
      ['3 14:00', model('away')], ['3 14:01', model('away')], ['3 14:04', model('yes')],
      // a step that waits asks again and again
      ...['9 14:00', '9 14:01', '9 14:06', '9 14:12', '9 14:20', '9 14:40', '9 15:10'].map((time): [string, Deed] => [time, model('away')]), ['9 15:30', model('yes')],
      // it was asked once and never again: whether it was away for long, nobody knows
      ['16 14:00', model('away')], ['17 14:00', model('yes')],
      // somebody has taken the key away
      ['23 14:00', model('refused')], ['23 14:07', model('refused')], ['23 14:30', model('refused')], ['23 14:50', model('yes')],
      // whatever waited for it was canceled
      ['26 14:00', model('away')], ['26 14:08', model('away')],
    ],
    told: [[MODEL, '9 14:06', '9 15:30'], [MODEL, '23 14:07', '23 14:50'], [MODEL, '26 14:08', '26 16:08']],
  },
  approval_waits: {
    when: {}, forMinutes: ALERT_NUMBERS.approvalMinutes,
    does: [
      ['2 08:00', (at) => w.approval('quick', at)], ['3 07:30', (at) => w.decide('quick', at)],
      ['8 08:00', (at) => w.approval('slow', at)], ['8 20:00', (at) => w.approval('second', at)], ['9 14:00', (at) => w.decide('slow', at)], ['9 15:00', (at) => w.decide('second', at)],
      ['27 12:00', (at) => w.approval('other', at, 'legal')],
    ],
    told: [[{ role: 'finance-lead' }, '9 08:00', '9 14:00'], [{ role: 'legal' }, '28 12:00', null]],
  },
  schedule_late: {
    when: {}, forMinutes: ALERT_NUMBERS.scheduleMinutes,
    does: [
      ['1 00:01', () => w.schedule('nightly', timeOf('3 02:00'))], ['3 02:05', () => w.schedule('nightly', timeOf('6 02:00'))],
      ['6 03:00', () => w.schedule('nightly', timeOf('20 02:00'))],
      // a person holds it: that is on purpose
      ['19 12:00', (at) => w.schedule('nightly', timeOf('20 02:00'), at)],
    ],
    told: [[{ schedule: 'nightly' }, '6 02:15', '6 03:00']],
  },
  queue_long: {
    when: { runs: 10 }, forMinutes: ALERT_NUMBERS.queue.minutes,
    does: [
      ['5 10:00', queue(12)], ['5 10:10', queue(-12)],
      ['11 10:00', queue(12)], ['11 11:00', queue(-3)], ['11 11:20', queue(3)], ['11 12:00', queue(-12)],
      // near the limit, and never over it
      ['18 10:00', queue(10)], ['18 12:00', queue(-10)],
      // the area is held: then they wait because of that
      ['24 10:00', () => void (w.isStopped = true)], ['24 10:01', queue(12)], ['24 11:00', queue(-12)], ['24 11:01', () => void (w.isStopped = false)],
    ],
    told: [[{}, '11 10:15', '11 12:00']],
  },
  ends_soon: {
    when: { days: ALERT_NUMBERS.endsInDays },
    // the last day of an agent is over at midnight of the area
    does: [['1 00:01', () => w.lastDay('2026-12-23')], ['10 09:00', () => w.lastDay('2027-06-30')], ['12 09:00', () => w.lastDay('2027-03-01', 'other')]],
    told: [[{ what: 'agent', package: 'refunds', agent: 'clerk' }, '9 23:00', '10 09:00']],
  },
  action_unknown: {
    when: {}, forMinutes: ALERT_NUMBERS.unknownActionMinutes,
    does: [['4 10:00', (at) => w.action('soon', at)], ['4 10:08', (at) => w.cleared('soon', at)], ['16 10:00', (at) => w.action('late', at)], ['16 18:00', (at) => w.cleared('late', at)]],
    told: [[{}, '16 10:10', '16 18:00']],
  },
  model_changed: {
    when: {},
    does: [
      // the first answer that this area has heard of is no change, and neither is the same one again
      ['2 09:00', (at) => w.answeredAs('large-1', at)], ['3 09:00', (at) => w.answeredAs('large-1', at)], ['3 10:00', (at) => w.answeredAs('small-1', at, 'small')],
      ['8 14:00', (at) => w.answeredAs('large-2', at)],
      // while its maker changes, both answer in turns
      ['8 15:00', (at) => w.answeredAs('large-1', at)], ['8 16:00', (at) => w.answeredAs('large-2', at)],
      // two on one day are two
      ['20 09:00', (at) => w.answeredAs('large-3', at)], ['20 11:00', (at) => w.answeredAs('large-4', at)],
    ],
    told: [[{ connection: 'main', model: 'large', version: 'large-2' }, '8 14:00', '9 14:00'], [{ connection: 'main', model: 'large', version: 'large-3' }, '20 09:00', '21 09:00'], [{ connection: 'main', model: 'large', version: 'large-4' }, '20 11:00', '21 11:00']],
  },
  request_due: {
    when: { days: 7 },
    does: [
      // the month runs from the day on which the letter came, so nobody waits with this until the day comes near
      ['4 10:00', (at) => w.mayHaveAsked(ASKS[0], '2026-12-01', at)], ['4 12:00', (at) => w.mayHaveAsked(ASKS[1], '2026-12-03', at)], ['4 15:00', (at) => w.askedNothing(ASKS[0], at)], ['4 16:00', (at) => w.askedNothing(ASKS[1], at)],
      // seven days before it in the time of the area, and it stays when the day is over
      ['1 00:01', async (at) => void (requests.slow = await w.requested('2026-12-18', at))], ['21 09:00', (at) => w.answered(requests.slow!, at)],
      ['2 00:01', async (at) => void (requests.soon = await w.requested('2026-12-29', at))], ['20 09:00', (at) => w.answered(requests.soon!, at)],
      ['3 00:01', async (at) => void (await w.requested('2027-01-20', at))],
    ],
    told: [[{ what: 'may_have_come' }, '4 10:00', '4 16:00'], [{ what: 'noted', request: '1' }, '10 23:00', '21 09:00']],
  },
  promise_due: {
    when: { days: 1 },
    does: [
      // two of one day are one message: it is over when the last one is kept
      ['7 10:00', (at) => w.promised(PROMISES[0], '2026-12-10', at)], ['7 11:00', (at) => w.promised(PROMISES[1], '2026-12-10', at)], ['9 12:00', (at) => w.keptPromise(PROMISES[0], at)], ['11 08:00', (at) => w.keptPromise(PROMISES[1], at)],
      // what a letter wants by the same day is a message of its own, and no longer one as soon as something was done for it
      ['7 13:00', (at) => w.setDay(PROMISES[4], '2026-12-10', at)], ['9 15:00', (at) => w.keptPromise(PROMISES[4], at)],
      // somebody has it before its day comes near
      ['7 12:00', (at) => w.promised(PROMISES[2], '2026-12-16', at)], ['8 12:00', (at) => w.keptPromise(PROMISES[2], at)],
      // nobody ever does it: after two weeks it stands on its page alone
      ['12 09:00', (at) => w.promised(PROMISES[3], '2026-12-13', at)],
    ],
    told: [[{ due: '2026-12-10' }, '8 23:00', '11 08:00'], [{ due: '2026-12-10', of: 'them' }, '8 23:00', '9 15:00'], [{ due: '2026-12-13' }, '12 09:00', '27 23:00']],
  },
  came_back: {
    when: {},
    does: [
      // two of one day are one message: it is over when somebody has seen to the last one
      ['7 10:00', (at) => w.cameBack('back-1', at)], ['7 15:00', (at) => w.cameBack('back-2', at)], ['8 09:00', (at) => w.seenTo('back-1', at)], ['8 16:00', (at) => w.seenTo('back-2', at)],
      // one of another day is a message of its own, and nobody ever sees to it
      ['12 11:00', (at) => w.cameBack('back-3', at)],
    ],
    told: [[{ package: 'refunds', workflow: 'refund', came: '2026-12-07' }, '7 10:00', '8 16:00'], [{ package: 'refunds', workflow: 'refund', came: '2026-12-12' }, '12 11:00', '26 11:00']],
  },
  danger_reported: {
    when: {},
    // each letter by itself, until somebody looks after it
    does: [['6 10:00', (at) => w.mayBeHurt(HURT[0], at)], ['6 11:00', (at) => w.mayBeHurt(HURT[1], at)], ['6 12:00', (at) => w.looksAfter(HURT[0], at)]],
    told: [[{ report: HURT[0] }, '6 10:00', '6 12:00'], [{ report: HURT[1] }, '6 11:00', null]],
  },
  tries_over: {
    when: {},
    does: [
      // it is tried again, and went well in the end
      ['5 02:00', (at) => w.triesOf('again', at, { state: 'waits' })], ['5 02:30', () => w.sql`update run_series set state = 'done', next_at = null where id = 'again'`],
      ['7 02:00', (at) => w.triesOf('night', at, { tries: 3 })],
      ['21 02:00', (at) => w.triesOf('booked', at, { state: 'asks' })], ['21 09:00', () => w.sql`update run_series set state = 'done', why = null where id = 'booked'`],
    ],
    told: [[{ run: 'night' }, '7 02:00', '8 02:00'], [{ run: 'booked' }, '21 02:00', '21 09:00']],
  },
  calls_wrong: {
    when: {},
    does: [
      // two of them went wrong, and the third one was good again
      ...['2 01:00', '2 01:10'].map((time): [string, Deed] => [time, wrong]), ['2 01:20', call()],
      // three in a row, and a service that is away for a day is told once
      ...Array.from({ length: 24 }, (_, hour): [string, Deed] => [`12 ${String(hour).padStart(2, '0')}:30`, wrong]), ['13 00:30', call()],
      // somebody has paused it: that is known
      ...['17 01:00', '17 01:10'].map((time): [string, Deed] => [time, wrong]), ['17 01:15', (at) => w.sql`update triggers set paused_at = ${at} where id = ${EXPORT}`], ['17 01:20', wrong], ['17 03:00', call()],
      ['17 03:01', () => w.sql`update triggers set paused_at = null where id = ${EXPORT}`],
      // it wants to hear of slow ones, and of no failure
      ['25 01:00', (at) => w.callOf(QUICK, at, { tookMs: 9_999, tell: SLOW })], ['25 02:00', (at) => w.callOf(QUICK, at, { tookMs: 10_500, tell: SLOW })], ['25 03:00', (at) => w.callOf(QUICK, at, { tookMs: 40, tell: SLOW })],
      ...['26 01:00', '26 02:00', '26 03:00', '26 04:00'].map((time): [string, Deed] => [time, (at) => w.callOf(QUICK, at, { status: 500, tell: SLOW })]), ['26 05:00', (at) => w.callOf(QUICK, at, { tell: SLOW })],
    ],
    told: [[{ schedule: EXPORT, what: 'failed' }, '12 02:30', '13 00:30'], [{ schedule: QUICK, what: 'slow' }, '25 02:00', '25 03:00']],
  },
}
let late = ''

/** The requests of `request_due`, by their numbers. */
const requests: { slow?: number; soon?: number } = {}
const PROMISES = ['5f0e8a52-1c1c-4b0e-9a51-0c4d5b0a0011', '5f0e8a52-1c1c-4b0e-9a51-0c4d5b0a0012', '5f0e8a52-1c1c-4b0e-9a51-0c4d5b0a0013', '5f0e8a52-1c1c-4b0e-9a51-0c4d5b0a0014', '5f0e8a52-1c1c-4b0e-9a51-0c4d5b0a0015'] as const
const ASKS = ['5f0e8a52-1c1c-4b0e-9a51-0c4d5b0a0001', '5f0e8a52-1c1c-4b0e-9a51-0c4d5b0a0002'] as const

test('each kind comes when it should, and not when it should not', async () => {
  for (const kind of ALERT_KINDS) {
    const { when, forMinutes = 0 } = MONTH[kind]
    w.rule(kind.replaceAll('_', '-'), { when: { kind, ...when }, forMinutes, tell: [{ by: 'email', roles: ['operator'] }], againMinutes: null })
  }
  const daily = Object.values(MONTH).flatMap(({ daily: each }) => (each ? Array.from({ length: 30 }, (_, day) => ({ at: timeOf(`${day + 1} ${each[0]}`), deed: (at: Date) => each[1](at, day + 1), isDaily: true })) : []))
  const deeds = [...daily, ...Object.values(MONTH).flatMap(({ does }) => does.map(([time, deed]) => ({ at: timeOf(time), deed, isDaily: false })))].toSorted((a, b) => a.at.getTime() - b.at.getTime())
  const told = Object.entries(MONTH).flatMap(([kind, month]) => month.told.map(([about, opened, over]) => ({ alert: kind.replaceAll('_', '-'), about, opened: timeOf(opened), over: over === null ? null : timeOf(over) })))
  // every minute around whatever happens or should happen, long enough for the 15 minutes of a queue, and at most half an hour else
  const near = [...deeds.filter(({ isDaily }) => !isDaily).map(({ at }) => at), ...told.flatMap(({ opened, over }) => [opened, ...(over ? [over] : [])])].map((at) => at.getTime())
  const desk = w.desk()
  for (const end = timeOf('31').getTime(); w.clock.at.getTime() < end;) {
    while (deeds[0] && deeds[0].at <= w.clock.at) {
      const { at, deed } = deeds.shift()!
      await deed(at)
    }
    await w.step(desk)
    const now = w.clock.at.getTime()
    const next = Math.min(...near.map((at) => at - 6 * MINUTE).filter((from) => from > now))
    w.later(near.some((at) => now >= at - 6 * MINUTE && now < at + 20 * MINUTE) ? MINUTE : Math.min(30 * MINUTE, next - now))
  }
  const found = await w.told()
  const isNear = (is: Date | null, should: Date | null): boolean => (is === null || should === null ? is === should : is >= should && is <= plus(should, 2))
  const strange = found.filter((one) => !told.some(({ alert, about, opened, over }) => alert === one.alert && Bun.deepEquals(about, one.about) && isNear(one.opened, opened) && isNear(one.over, over)))
  expect(strange).toEqual([])
  expect(found.length).toBe(told.length)
  // one message for its beginning and one for its end, and one between them on the 15th: the budget that was nearly used is used up
  expect(w.mails.filter(({ subject }) => subject.includes('is used up') && !subject.includes('Over:')).length).toBe(1)
  // what was found on a day is told once, and nobody hears that the day is over. Of tries that are over, of what a rule has found, and of another model behind a name, there is no end
  expect(w.mails.length).toBe(told.length + told.filter(({ alert, about, over }) => over !== null && about.day === undefined && !['tries-over', 'rule-found', 'model-changed'].includes(alert)).length + 1)
  expect(w.mails.map(({ subject }) => subject).filter((subject) => subject.includes('"refunds.refund" of '))).toEqual([
    '[Finance] "refunds.refund" of 2026-12-07 at 02:00 (Europe/Berlin) did not go well, 3 times', '[Finance] "refunds.refund" of 2026-12-21 at 03:00 (Europe/Berlin) failed, and somebody has to go on with it',
  ])
}, 600_000)
