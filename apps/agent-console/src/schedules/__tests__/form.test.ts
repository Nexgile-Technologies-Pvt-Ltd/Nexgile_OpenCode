/** What a person writes for a schedule, and the setting that becomes of it. That the Runtime takes each setting of the form is a test in the browser (`e2e/schedules.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { FormChoices } from '../../choices/chosen.ts'
import { draftOf, emptyDraft, fieldDraft, isSame, type OneSchedule, placeOf, read, type ScheduleDraft, type ScheduleValue, takesTime, timesFor } from '../form.ts'
import { idOf, newName } from '../names.ts'
import { whenOf } from '../when.ts'

const INPUT = {
  type: 'object',
  properties: {
    order: { type: 'string', title: 'Order' },
    day: { type: 'string', format: 'date' },
    kind: { type: 'string', enum: ['letter', 'parcel'] },
    pieces: { type: 'integer', minimum: 1 },
    weight: { type: 'string', format: 'decimal' },
    careful: { type: 'boolean' },
    papers: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, at: { type: 'string', format: 'date-time' } }, required: ['name'] } },
  },
  required: ['order'],
} as unknown as ObjectData
const PACKAGE = { title: 'Every night', at: ['30 2 * * MON-FRI'], timeZone: 'Europe/Berlin', catchUp: 'last', input: { order: '${run.startedAt}' }, tryAgain: null } as NonNullable<OneSchedule['ofPackage']>

/** One as the Runtime tells of it, with this setting. */
function saved(value: ScheduleValue | null, ofPackage: OneSchedule['ofPackage'] = null): Pick<OneSchedule, 'schedule' | 'ofPackage' | 'setting'> {
  const all = { ...(ofPackage ?? { at: [], timeZone: 'UTC', catchUp: 'last', title: null }), whileRunning: 'start', ...value }
  const schedule = { title: all.title, at: all.at, timeZone: all.timeZone, leaveOut: value?.leaveOut ?? null, catchUp: all.catchUp, whileRunning: all.whileRunning, package: 'refunds', workflow: 'refund' }
  return { schedule: schedule as unknown as OneSchedule['schedule'], ofPackage, setting: { value, change: null } as unknown as OneSchedule['setting'] }
}
const own = (part: Partial<ScheduleDraft> = {}): ScheduleDraft => ({ ...emptyDraft('Europe/Berlin', 'refunds/refund'), title: 'Letters of a day', fields: { order: { from: 'time', time: 'day_before', value: undefined } }, ...part })
const problemsOf = (draft: ScheduleDraft, ofPackage: OneSchedule['ofPackage'] = null): Record<string, string> => Object.fromEntries(read(draft, INPUT, ofPackage).problems)

describe('one of the area', () => {
  test('a new one says everything, with what the page has drawn', () => {
    expect(read(own(), INPUT, null)).toEqual({
      problems: new Map(), lines: ['0 7 * * 1-5'],
      value: { title: 'Letters of a day', at: ['0 7 * * 1-5'], timeZone: 'Europe/Berlin', catchUp: 'last', whileRunning: 'leave_out', input: { order: { time: 'day_before' } } },
    })
  })

  test('what is missing stands at its place', () => {
    expect(problemsOf(emptyDraft('UTC'))).toEqual({ workflow: 'schedules.form.workflow.missing', title: 'schedules.form.title.missing', 'input.order': 'starts.field.missing' })
    // in a list with rows, each place of a row for itself
    expect(problemsOf(own({ fields: { ...own().fields, papers: { from: 'value', time: 'day_before', value: [{ at: '' }, { name: 'One' }, {}] } } }))).toEqual({ 'input.papers.0.name': 'starts.field.missing', 'input.papers.2.name': 'starts.field.missing' })
    expect(problemsOf(own({ title: '  ' }))).toEqual({ title: 'schedules.form.title.missing' })
    expect(problemsOf(own({ isHolidays: true, isDays: true }))).toEqual({ leaveOut: 'schedules.form.place.missing', days: 'schedules.form.ownDays.missing' })
    expect(problemsOf(own({ when: { ...own().when, times: [''] } }))).toEqual({ when: 'schedules.form.times.missing' })
    for (const most of ['', '0', '101', '1.5', '-3', 'many', '1.000', '1e9']) expect([most, problemsOf(own({ catchUp: 'all', whileRunning: 'wait', most }))]).toEqual([most, { catchUp: 'schedules.form.most.wrong' }])
    expect(problemsOf(own({ catchUp: 'all', whileRunning: 'leave_out', most: '100' }))).toEqual({ whileRunning: 'schedules.form.all.leavesOut' })
    expect(problemsOf(own({ catchUp: 'last', whileRunning: 'leave_out', most: 'many' }))).toEqual({})
  })

  test('comes back the same, whatever is in it', () => {
    const values: ScheduleValue[] = [
      { title: 'A', at: ['0 7 * * 1-5'], timeZone: 'Europe/Berlin', catchUp: 'none', whileRunning: 'start' },
      { title: 'مراجعة 🗓️ <b>', at: ['0 7 * 6 *', '0 9 * 7 *'], timeZone: 'Asia/Tokyo', catchUp: { all: 7 }, whileRunning: 'wait', leaveOut: { holidays: 'de-be', days: ['2026-12-24', '2026-12-31'] }, case: 'each_time' },
      { title: 'B', at: ['59 23 L * *'], timeZone: 'UTC', catchUp: 'last', whileRunning: 'leave_out', leaveOut: { days: ['2026-12-24'] } },
    ]
    const inputs: Array<ScheduleValue['input']> = [
      { order: { value: 'A-1' }, kind: { value: 'parcel' }, pieces: { value: 3 }, careful: { value: false } },
      { order: { time: 'moment' }, day: { time: 'last_month_end' }, careful: { value: true }, papers: { value: [{ name: 'one', at: '2026-12-28T07:00:00.000Z' }, { name: 'two' }] } },
    ]
    for (const one of values) {
      for (const input of inputs) {
        const value = { ...one, input }
        const draft = draftOf(saved(value), INPUT)
        const again = read(draft, INPUT, null)
        expect([...again.problems]).toEqual([])
        expect(again.value).toEqual(value as never)
        expect(isSame(draft, draftOf(saved(again.value), INPUT))).toBe(true)
      }
    }
  })

  test('an address is short, of small letters, and another one each time', () => {
    const name = newName('refunds/refund')
    expect(name).toMatch(/^refunds_refund__[a-z0-9]{8}$/)
    expect(newName('refunds/refund')).not.toBe(name)
    expect(newName('a/b', new Uint8Array(8))).toBe('a_b__aaaaaaaa')
    expect([idOf('a-1_b__k3f9a2xy'), idOf('a_b_nightly')]).toEqual(['a-1.b._k3f9a2xy', 'a.b.nightly'])
  })
})

describe('one of a package', () => {
  const draft = draftOf(saved(null, PACKAGE), INPUT)

  test('says nothing as long as it is as the package says, however the package writes its times', () => {
    expect(draft).toMatchObject({ title: 'Every night', when: { every: 'working_day', times: ['02:30'] }, fields: {} })
    expect(read(draft, INPUT, PACKAGE)).toEqual({ value: null, problems: new Map(), lines: ['30 2 * * 1-5'] })
    expect(read({ ...draft, title: ' Every night ' }, INPUT, PACKAGE).value).toBeNull()
    // an empty title is that of the package again
    expect(read({ ...draft, title: '' }, INPUT, PACKAGE)).toMatchObject({ value: null, problems: new Map() })
  })

  test('says only what is different', () => {
    const changed = (part: Partial<ScheduleDraft>) => read({ ...draft, ...part }, INPUT, PACKAGE).value
    expect(changed({ when: whenOf(['0 5 * * *']) })).toEqual({ at: ['0 5 * * *'] })
    expect(changed({ timeZone: 'UTC' })).toEqual({ timeZone: 'UTC' })
    expect(changed({ isHolidays: true, place: 'de-be' })).toEqual({ leaveOut: { holidays: 'de-be' } })
    expect(changed({ catchUp: 'none' })).toEqual({ catchUp: 'none' })
    expect(changed({ whileRunning: 'wait' })).toEqual({ whileRunning: 'wait' })
    expect(changed({ title: 'Mine' })).toEqual({ title: 'Mine' })
    expect(changed({ fields: { pieces: { from: 'value', value: '3', time: 'day' }, order: { from: 'package', value: 'x', time: 'day' } } })).toEqual({ input: { pieces: { value: 3 } } })
  })
})

test('a field begins with what its package says, waits for a value where one is needed, and is left out otherwise', () => {
  const from = (name: string, ofPackage: OneSchedule['ofPackage']) => fieldDraft(name, INPUT, ofPackage).from
  expect([from('order', PACKAGE), from('order', null), from('pieces', PACKAGE), from('pieces', null)]).toEqual(['package', 'value', 'empty', 'empty'])
})

test('a value that nobody can read is no value', () => {
  const written = (value: string, name = 'pieces') => read(own({ fields: { ...own().fields, [name]: { from: 'value', value, time: 'day' } } }), INPUT, null)
  // a thousand, or a little more than one?
  expect([...written('1.234', 'weight').problems]).toEqual([['input.weight', 'inbox.field.unclear']])
  expect(written('1.234', 'weight').value!.input).toEqual({ order: { time: 'day_before' } })
  // the Runtime knows better than the page why this is wrong
  expect(written('three').value!.input).toMatchObject({ pieces: { value: 'three' } })
  expect([...written('').problems]).toEqual([['input.pieces', 'starts.field.missing']])
})

test('texts and days go with the time, and a field for a day takes no month', () => {
  const { order, day, kind, pieces, papers } = INPUT.properties as Record<string, never>
  expect([order, day, kind, pieces, papers].map((schema) => takesTime(schema!))).toEqual([true, true, false, false, false])
  const all = [{ id: 'day', now: '2026-12-28' }, { id: 'last_month', now: '2026-11' }, { id: 'moment', now: '2026-12-28T10:00:00.000Z' }] as never
  expect(timesFor(day!, all).map(({ id }) => id)).toEqual(['day'])
  expect(timesFor(order!, all)).toHaveLength(3)
})

test('the place that the Runtime names is one of the form', () => {
  const places = { 'value.at.1': 'when', 'value.at': 'when', 'value.timeZone': 'timeZone', 'value.leaveOut.holidays': 'leaveOut', 'value.leaveOut': 'leaveOut', 'value.leaveOut.days.3': 'days', 'value.catchUp.all': 'catchUp', 'value.input.order': 'input.order', 'value.input.order.value': 'input.order', 'value.input.papers.value.0.name': 'input.papers.0.name', 'connections.supplier': 'connections.supplier', 'value.connections.supplier': 'connections.supplier', 'value.case': 'case', value: 'workflow', '': 'workflow', 'at.0': 'when', input: 'input' }
  expect(Object.fromEntries(Object.keys(places).map((field) => [field, placeOf(field)]))).toEqual(places)
})

test('two drafts are the same when the same would be kept', () => {
  const one = own()
  expect(isSame(one, own({ title: ' Letters of a day ', when: { ...one.when, date: '9' }, place: 'de-be', days: ['2026-12-24'], most: '3' }))).toBe(true)
  for (const part of [{ title: 'Other' }, { timeZone: 'UTC' }, { isHolidays: true }, { eachTime: true }, { when: { ...one.when, times: ['08:00'] } }, { fields: {} }] as const) expect([part, isSame(one, own(part))]).toEqual([part, false])
})

test('which of several connections its runs work with: the usual one unless it says another, and a workflow without a choice says nothing', () => {
  const choice = (key: string, isForYou = true) => ({ key, title: null, leadsTo: null, for: null, isForYou })
  const choices = [{ name: 'supplier', title: null, usual: null, choices: [choice('north'), choice('south'), choice('west', false)] }, { name: 'ledger', title: null, usual: 'de', choices: [choice('de'), choice('at')] }] as unknown as FormChoices[]
  const written = (connections: Record<string, string>) => read(own({ connections }), INPUT, null, null, undefined, choices)
  // without a usual one nothing would start at six in the morning, so it is asked now
  expect(written({}).problems.get('connections.supplier')).toBe('starts.form.choice.missing')
  expect([...written({ supplier: 'south' }).problems.keys()].filter((at) => at.startsWith('connections'))).toEqual([])
  expect(written({ supplier: 'south' }).value?.connections).toEqual({ supplier: 'south' })
  expect(written({ supplier: 'gone' }).problems.get('connections.supplier')).toBe('starts.form.choice.wrong')
  expect(written({ supplier: 'west', ledger: 'at' }).problems.get('connections.supplier')).toBe('starts.form.choice.wrong')
  expect(read(own({}), INPUT, null).value).not.toHaveProperty('connections')
  expect(isSame(own({ connections: { supplier: 'south', ledger: 'de' } }), own({ connections: { ledger: 'de', supplier: 'south' } }))).toBe(true)
  expect(isSame(own({ connections: { supplier: 'south' } }), own({ connections: { supplier: 'north' } }))).toBe(false)
})
