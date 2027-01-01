/** What is typed into the form of a watched number (USE-6), and what of it goes to the platform. */
import { afterEach, describe, expect, test } from 'bun:test'
import { NumberWatchBody, NumberWatchTryBody } from '@nexgile/platform-client'
import { setupI18n } from '@nexgile/shared/i18n'
import { bodyOf, changesOf, decimalIn, draftOf, mergedWith, startsOf, tryOf, wrongIn, type Draft } from '../draft'
import { speak, watch } from './watches'

setupI18n()
afterEach(() => speak('en'))
const fresh = (more: Partial<Draft> = {}): Draft => ({ ...draftOf(null, { noDays: false }), limit: '95', timeZone: 'UTC', ...more })
const task = { workspaceId: 'w1', workspace: 'Shop', taskId: 't1', name: 'Find out why' }

describe('a number that somebody types', () => {
  test('is read as people write it', () => {
    const read: Record<string, string> = {
      '95': '95', ' 95 ': '95', '95.5': '95.5', '95,5': '95.5', '95,50': '95.50', '-3': '-3', '−3,5': '-3.5', '–2': '-2', '95 %': '95', '95%': '95', '412 300': '412300', '412 300,50': '412300.50', '412’300': '412300',
      '007': '7', '0': '0', '-0': '0', '-0.00': '0.00', '0.125': '0.125', '1234.567': '1234.567', '12.5000': '12.5000', '123456789012345678': '123456789012345678',
    }
    for (const [typed, value] of Object.entries(read)) expect([typed, decimalIn(typed)]).toEqual([typed, value])
  })
  test('is refused where thousands can be meant: nobody would see that 412,300 was read as 412.3', () => {
    for (const typed of ['412,300', '412.300', '1,000', '1.234.567', '1,234,567.89', '-4.500', '12,345 %']) expect([typed, decimalIn(typed)]).toEqual([typed, 'many'])
  })
  test('is no number', () => {
    for (const typed of ['', ' ', '-', '%', 'ninety', '1e3', '0x10', '95 EUR', '1..2', '95.', '.5', '1.2345678', '1234567890123456789', 'Infinity', '5-3', '1/2', '٩٥']) expect([typed, decimalIn(typed)]).toEqual([typed, 'none'])
  })
})

describe('the form', () => {
  test('of a new watch is whole as soon as a limit is typed', () => {
    const empty = draftOf(null, { noDays: false })
    expect(wrongIn(empty)).toBe('limit')
    const body = bodyOf(fresh())
    expect(body).toEqual({ days: 1, rule: { is: 'under', limit: '95' }, leastRows: null, twice: false, quietDays: 3, when: { days: [1, 2, 3, 4, 5, 6, 7] }, time: '07:00', timeZone: 'UTC', me: true, people: [], rooms: [] })
    expect(NumberWatchBody.safeParse({ id: crypto.randomUUID(), numberId: 'on-time', ...body }).success).toBe(true)
  })
  test('has no days where the number has none', () => {
    expect(draftOf(null, { noDays: true }).days).toBeNull()
  })
  test('says what has to be put right, in the order of the form', () => {
    const wrong: [Partial<Draft>, ReturnType<typeof wrongIn>][] = [
      [{ limit: 'many', quietDays: '0' }, 'limit'], [{ limit: '1,000' }, 'limitMany'], [{ is: 'over', limit: '' }, 'limit'], [{ is: 'no_value', limit: '' }, null],
      [{ is: 'changes', percent: '0' }, 'percent'], [{ is: 'changes', percent: '0,0' }, 'percent'], [{ is: 'changes', percent: '-5' }, 'percent'], [{ is: 'changes', percent: '5.55' }, 'percent'], [{ is: 'changes', percent: '10001' }, 'percent'], [{ is: 'changes', percent: '1,000' }, 'percent'],
      [{ is: 'changes', percent: '0,1' }, null], [{ is: 'changes', percent: '10000', limit: '' }, null],
      [{ hasLeast: true, least: '0' }, 'least'], [{ hasLeast: true, least: '2.5' }, 'least'], [{ hasLeast: true, least: '' }, 'least'], [{ hasLeast: false, least: 'x' }, null], [{ hasLeast: true, least: '1' }, null],
      [{ every: 'week', weekDays: [] }, 'weekDays'], [{ every: 'day', weekDays: [] }, null], [{ time: '' }, 'time'],
      [{ me: false }, 'nobody'], [{ me: false, rooms: ['r'] }, null], [{ me: false, tasks: [task] }, null], [{ me: false, people: [{ id: 'p', name: 'Adam', mayAsk: true }] }, null],
      [{ quietDays: '0' }, 'quiet'], [{ quietDays: '1,5' }, 'quiet'], [{ quietDays: '' }, 'quiet'], [{ quietDays: '999999' }, 'quiet'],
    ]
    for (const [more, what] of wrong) expect([more, wrongIn(fresh(more))]).toEqual([more, what])
  })
  test('whatever passes it passes the format of the platform', () => {
    for (const more of [{ is: 'changes', percent: '12,5', twice: true }, { is: 'no_value', twice: true }, { every: 'hour', time: '07:35' }, { every: 'month', monthDay: 28 }, { every: 'week', weekDays: [1, 3] }, { days: null, hasLeast: true, least: '20' }, { limit: '-0,5 %' }] as Partial<Draft>[]) {
      const draft = fresh(more)
      expect(wrongIn(draft)).toBeNull()
      const read = NumberWatchBody.safeParse({ id: crypto.randomUUID(), numberId: 'on-time', ...bodyOf(draft) })
      expect([more, read.success ? null : read.error.issues]).toEqual([more, null])
    }
    // two values in a row are asked for only where each value is judged alone
    expect(bodyOf(fresh({ is: 'changes', twice: true })).twice).toBe(false)
  })
  test('can be tried before anybody is chosen and before the times are right', () => {
    const asked = tryOf('on-time', fresh({ me: false, every: 'week', weekDays: [], time: '', quietDays: '' }))
    expect(asked).toEqual({ numberId: 'on-time', days: 1, rule: { is: 'under', limit: '95' }, leastRows: null, timeZone: 'UTC', isHourly: false, hasOthers: false })
    expect(NumberWatchTryBody.safeParse(asked).success).toBe(true)
    expect(tryOf('on-time', fresh({ tasks: [task], every: 'hour' }))).toMatchObject({ isHourly: true, hasOthers: true })
    for (const more of [{ limit: '' }, { limit: '1,000' }, { hasLeast: true, least: '' }]) expect(tryOf('on-time', fresh(more))).toBeNull()
  })
})

describe('a watch that is there', () => {
  test('comes back from the form as it was, in every language', async () => {
    const all = [
      watch(), watch({ rule: { is: 'over', limit: '412300.50' } }), watch({ rule: { is: 'under', limit: '412.125' } }), watch({ rule: { is: 'under', limit: '-0.125' } }), watch({ rule: { is: 'changes', percent: 12.5 }, days: 7 }), watch({ rule: { is: 'no_value' }, days: null, twice: true, leastRows: 20 }),
      watch({ when: { each: 'hour' }, time: '00:35' }), watch({ when: { monthDay: 28 } }), watch({ when: { days: [1, 3] }, me: false, people: [{ id: 'u1', name: 'Adam', mayAsk: true }], rooms: [{ id: 'r1', name: '#shop', program: 'Slack', isPrivate: false }] as never, quietDays: 10 }),
    ]
    for (const language of ['en', 'de']) {
      await speak(language)
      for (const one of all) {
        const draft = draftOf(one, { noDays: false })
        expect([language, one.rule, wrongIn(draft), changesOf(one, draft)]).toEqual([language, one.rule, null, {}])
      }
    }
  })
  test('a limit stands in the form as the language of the page writes it', async () => {
    expect(draftOf(watch({ rule: { is: 'under', limit: '95.50' } }), { noDays: false }).limit).toBe('95.5')
    await speak('de')
    expect(draftOf(watch({ rule: { is: 'under', limit: '95.50' } }), { noDays: false }).limit).toBe('95,5')
    expect(draftOf(watch({ rule: { is: 'under', limit: '100.00' } }), { noDays: false }).limit).toBe('100')
    expect(draftOf(watch({ rule: { is: 'under', limit: '100' } }), { noDays: false }).limit).toBe('100')
    expect(draftOf(watch({ rule: { is: 'under', limit: '412.125' } }), { noDays: false }).limit).toBe('412,1250')
  })
  test('only what was changed is sent, so nothing of another window goes back', () => {
    const before = watch({ people: [{ id: 'u1', name: 'Adam', mayAsk: true }, { id: 'u2', name: 'Mia', mayAsk: false }] })
    const draft = draftOf(before, { noDays: false })
    expect(changesOf(before, { ...draft, limit: '90' })).toEqual({ rule: { is: 'under', limit: '90' } })
    expect(changesOf(before, { ...draft, people: [...draft.people].reverse() })).toEqual({})
    expect(changesOf(before, { ...draft, people: [draft.people[1]!], quietDays: '5', every: 'hour', time: '07:05' })).toEqual({ people: ['u2'], quietDays: 5, when: { each: 'hour' }, time: '07:05' })
    expect(changesOf(before, { ...draft, is: 'changes', twice: true })).toEqual({ rule: { is: 'changes', percent: 10 } })
  })
  test('another window changed it: what was touched here stays, and the rest is as it is now', () => {
    const before = watch()
    const was = draftOf(before, { noDays: false })
    const now = draftOf(watch({ version: 2, quietDays: 9, rule: { is: 'over', limit: '80' }, people: [{ id: 'u1', name: 'Adam', mayAsk: true }] }), { noDays: false })
    const next = mergedWith({ ...was, limit: '90', time: '08:00' }, was, now)
    expect(next).toMatchObject({ is: 'over', limit: '90', quietDays: '9', time: '08:00', people: [{ id: 'u1' }] })
    expect(mergedWith(was, was, now)).toEqual(now)
  })
  test('its tasks: what is new, and what goes', () => {
    const before = watch({ tasks: [{ ...task, triggerId: 'a' }, { ...task, taskId: 't2', name: 'Other', triggerId: 'b' }] as never })
    const draft = draftOf(before, { noDays: false })
    expect(startsOf(before, draft)).toEqual({ add: [], remove: [] })
    const { add, remove } = startsOf(before, { tasks: [draft.tasks[1]!, { ...task, workspaceId: 'w2' }] })
    expect(add.map(({ workspaceId, taskId }) => [workspaceId, taskId])).toEqual([['w2', 't1']])
    expect(remove.map(({ triggerId }) => triggerId)).toEqual(['a'])
    expect(startsOf(null, { tasks: [task] })).toEqual({ add: [task], remove: [] })
  })
})
