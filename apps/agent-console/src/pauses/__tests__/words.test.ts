/** What somebody writes to plan a pause, as the Runtime takes it, and how the plans are said (docs/agents/stops.md#a-pause-that-is-planned). */
import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { isSamePlan, NEW_PLAN, type PlanDraft, type PlannedPause, readPlan, timesOf } from '../words.ts'

const BERLIN = 'Europe/Berlin'
const NOW = Date.parse('2027-01-04T09:00:00Z')
const once = (from: string, to: string): PlanDraft => ({ ...NEW_PLAN, how: 'once', from, to })

describe('what goes to the Runtime', () => {
  test('a day and a time are those on the clock of the area, in winter, in summer and in the night in which it changes', () => {
    expect(readPlan(once('2027-01-10T20:00', '2027-01-11T06:00'), NOW, BERLIN)).toEqual({ once: { from: '2027-01-10T19:00:00.000Z', to: '2027-01-11T05:00:00.000Z' } })
    expect(readPlan(once('2027-07-10T20:00', '2027-07-11T06:00'), NOW, BERLIN)).toEqual({ once: { from: '2027-07-10T18:00:00.000Z', to: '2027-07-11T04:00:00.000Z' } })
    expect(readPlan(once('2027-03-28T01:00', '2027-03-28T04:00'), NOW, BERLIN)).toEqual({ once: { from: '2027-03-28T00:00:00.000Z', to: '2027-03-28T02:00:00.000Z' } })
    expect(readPlan(once('2027-01-10T20:00', '2027-01-11T06:00'), NOW, 'Asia/Kolkata')).toEqual({ once: { from: '2027-01-10T14:30:00.000Z', to: '2027-01-11T00:30:00.000Z' } })
  })

  test('each week is sent as it is written: the Runtime knows the clock', () => {
    expect(readPlan(NEW_PLAN, NOW, BERLIN)).toEqual({ eachWeek: { days: [7], from: '02:00', to: '06:00', weeks: null } })
    expect(readPlan({ ...NEW_PLAN, days: [6, 7], clockFrom: '22:00', clockTo: '04:30', week: 'last' }, NOW, BERLIN)).toEqual({ eachWeek: { days: [6, 7], from: '22:00', to: '04:30', weeks: ['last'] } })
  })

  test('what is wrong is said at its field', () => {
    const wrong = (draft: PlanDraft): unknown => readPlan(draft, NOW, BERLIN)
    expect(wrong(once('', '2027-01-11T06:00'))).toEqual({ wrong: 'pauses.wrong.time', field: 'from' })
    expect(wrong(once('2027-01-10T20:00', ''))).toEqual({ wrong: 'pauses.wrong.time', field: 'to' })
    expect(wrong(once('2027-01-10T20:00', '2027-01-10T20:00'))).toEqual({ wrong: 'pauses.wrong.order', field: 'to' })
    expect(wrong(once('2027-01-04T08:00', '2027-01-04T10:00'))).toEqual({ wrong: 'pauses.wrong.over', field: 'to' })
    expect(wrong(once('2027-01-04T08:00', '2027-01-04T10:01'))).toHaveProperty('once')
    expect(wrong(once('2027-01-10T20:00', '2027-02-10T20:01'))).toEqual({ wrong: 'pauses.wrong.long', field: 'to' })
    expect(wrong(once('2028-01-10T20:00', '2028-01-10T22:00'))).toEqual({ wrong: 'pauses.wrong.far', field: 'from' })
    expect(wrong({ ...NEW_PLAN, days: [] })).toEqual({ wrong: 'pauses.wrong.days', field: 'days' })
    expect(wrong({ ...NEW_PLAN, clockFrom: '' })).toEqual({ wrong: 'pauses.wrong.clock', field: 'clockFrom' })
    expect(wrong({ ...NEW_PLAN, clockTo: '' })).toEqual({ wrong: 'pauses.wrong.clock', field: 'clockTo' })
  })
})

test('when it holds, in English and in German', () => {
  const say = (language: 'en' | 'de', plan: Partial<Pick<PlannedPause, 'once' | 'eachWeek'>>): string => timesOf(textsOf(language), { once: null, eachWeek: null, timeZone: BERLIN, ...plan })
  const week = (more: object): Pick<PlannedPause, 'eachWeek'> => ({ eachWeek: { days: [7], from: '02:00', to: '06:00', weeks: null, ...more } })
  const plans = [
    { once: { from: '2027-01-10T19:00:00.000Z', to: '2027-01-11T05:00:00.000Z' } }, week({}), week({ days: [6, 7], from: '22:00', to: '04:30' }),
    week({ days: [1, 2, 3, 4, 5, 6, 7] }), week({ weeks: ['first', 'third'] }), week({ weeks: ['last'], from: '22:00', to: '22:00' }),
  ]
  expect(plans.map((plan) => say('en', plan))).toMatchInlineSnapshot(`
    [
      "Once, from 10 January 2027 at 20:00 until 11 January 2027 at 06:00",
      "Each Sunday from 02:00 until 06:00",
      "Each Saturday and Sunday from 22:00 until 04:30 on the next day",
      "Each day from 02:00 until 06:00",
      "Each first and third Sunday of a month from 02:00 until 06:00",
      "Each last Sunday of a month from 22:00 until 22:00 on the next day",
    ]
  `)
  expect(plans.map((plan) => say('de', plan))).toMatchInlineSnapshot(`
    [
      "Einmal, vom 10. Januar 2027 um 20:00 bis zum 11. Januar 2027 um 06:00",
      "Jeden Sonntag von 02:00 bis 06:00",
      "Jeden Samstag und Sonntag von 22:00 bis 04:30 am nächsten Tag",
      "Jeden Tag von 02:00 bis 06:00",
      "Jeden ersten und dritten Sonntag im Monat von 02:00 bis 06:00",
      "Jeden letzten Sonntag im Monat von 22:00 bis 22:00 am nächsten Tag",
    ]
  `)
})

test('a plan is the same when only its answer got lost, and another one is not', () => {
  const plan = { covers: 'connection', id: 'ledger', once: null, eachWeek: { days: [7], from: '02:00', to: '06:00', weeks: null } } as unknown as PlannedPause
  const times = { eachWeek: { days: [7], from: '02:00', to: '06:00' } }
  expect(isSamePlan(plan, { covers: 'connection', id: 'ledger' }, times)).toBe(true)
  expect(isSamePlan(plan, { covers: 'connection', id: 'shop' }, times)).toBe(false)
  expect(isSamePlan(plan, { covers: 'connection', id: 'ledger' }, { eachWeek: { ...times.eachWeek, weeks: ['last'] } })).toBe(false)
  expect(isSamePlan(plan, { covers: 'connection', id: 'ledger' }, { once: { from: '2027-01-10T19:00:00.000Z', to: '2027-01-11T05:00:00.000Z' } })).toBe(false)
})
