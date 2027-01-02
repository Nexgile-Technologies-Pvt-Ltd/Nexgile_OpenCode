import { describe, expect, test } from 'bun:test'
import type { Weekday } from '@nexgile/agent-spec/work-times'
import { textsOf } from '../../i18n/all.ts'
import { draftOf, isSameDraft, problemsOfDraft, valueOfDraft, type DayDraft } from '../draft.ts'
import { hoursInWords, linesOfWeek, nameOfDay } from '../words.ts'

const SAID = { week: { mon: '08:00-16:30', tue: '08:00-16:30', wed: '08:00-16:30', thu: '08:00-16:30', fri: '08:00-14:00' }, holidays: 'de-be', closed: ['2027-12-31', '2027-12-24'] }
const withDay = (draft: ReturnType<typeof draftOf>, day: Weekday, part: Partial<DayDraft>) => ({ ...draft, week: { ...draft.week, [day]: { ...draft.week[day], ...part } } })

describe('the fields', () => {
  test('nobody has said anything: the usual week stands there, and nothing is saved until somebody turns it on', () => {
    for (const nothing of [{}, null, undefined]) {
      const draft = draftOf(nothing)
      expect([draft.isSaid, valueOfDraft(draft), problemsOfDraft(draft).size]).toEqual([false, {}, 0])
      const on = { ...draft, isSaid: true }
      expect(isSameDraft(draft, on)).toBe(false)
      expect(valueOfDraft(on)).toEqual({ week: { mon: '09:00-17:00', tue: '09:00-17:00', wed: '09:00-17:00', thu: '09:00-17:00', fri: '09:00-17:00' } })
    }
  })

  test('what is saved is read again as the same, with the days in their order', () => {
    const draft = draftOf(SAID)
    expect(valueOfDraft(draft)).toEqual({ ...SAID, closed: ['2027-12-24', '2027-12-31'] })
    expect(isSameDraft(draft, draftOf(valueOfDraft(draft)))).toBe(true)
  })

  test('a day that is free has the hours of the first working day, for whoever turns it on', () => {
    expect(valueOfDraft(withDay(draftOf(SAID), 'sat', { isOn: true })).week).toMatchObject({ sat: '08:00-16:30' })
  })

  test('midnight is the end of a day, and a night shift ends on the next one', () => {
    const draft = draftOf({ week: { mon: '00:00-24:00', tue: '14:00-24:00', wed: '22:00-06:00' } })
    expect([draft.week.mon, draft.week.tue.until]).toEqual([{ isOn: true, from: '00:00', until: '00:00' }, '00:00'])
    expect(valueOfDraft(draft)).toEqual({ week: { mon: '00:00-24:00', tue: '14:00-24:00', wed: '22:00-06:00' } })
    expect(problemsOfDraft(draft).size).toBe(0)
  })

  test('a switch without its value is another draft, and says what is missing', () => {
    const now = draftOf(SAID)
    const draft = { ...now, isHolidays: true, place: '', isDays: true, days: [] }
    expect(isSameDraft(now, draft)).toBe(false)
    const without = draftOf({ week: SAID.week })
    expect(isSameDraft(without, { ...without, isHolidays: true })).toBe(false)
    expect([...problemsOfDraft(draft)]).toEqual([['leaveOut', 'schedules.form.place.missing'], ['days', 'schedules.form.ownDays.missing']])
  })

  test('hours that are none, and a week without a day', () => {
    expect([...problemsOfDraft(withDay(withDay(draftOf(SAID), 'mon', { from: '' }), 'tue', { until: '08:00' }))]).toEqual([['mon', 'workTime.hours.missing'], ['tue', 'workTime.hours.same']])
    const free = draftOf({ week: { mon: '09:00-17:00' } })
    expect([...problemsOfDraft(withDay(free, 'mon', { isOn: false }))]).toEqual([['week', 'workTime.week.none']])
    // whoever turns it off again has nothing to repair
    expect(problemsOfDraft({ ...withDay(free, 'mon', { from: '' }), isSaid: false }).size).toBe(0)
  })
})

describe('in words', () => {
  const [en, de] = [textsOf('en'), textsOf('de')]
  test('days with the same hours stand in one line, and the free ones come last', () => {
    expect(linesOfWeek(en, SAID.week)).toEqual([{ days: 'Monday to Thursday', hours: '08:00 to 16:30' }, { days: 'Friday', hours: '08:00 to 14:00' }, { days: 'Saturday and Sunday', hours: 'Free' }])
    expect(linesOfWeek(de, { mon: '22:00-06:00', wed: '22:00-06:00', thu: '00:00-24:00' })).toEqual([
      { days: 'Montag', hours: '22:00 bis 06:00 am nächsten Tag' }, { days: 'Mittwoch', hours: '22:00 bis 06:00 am nächsten Tag' }, { days: 'Donnerstag', hours: 'Den ganzen Tag' }, { days: 'Dienstag, Freitag, Samstag und Sonntag', hours: 'Frei' },
    ])
  })

  test('each day by its name, and a day until midnight', () => {
    expect([nameOfDay(en, 'mon'), nameOfDay(de, 'sun'), hoursInWords(en, '14:00-24:00')]).toEqual(['Monday', 'Sonntag', '14:00 to 24:00'])
  })
})
