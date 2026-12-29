/** The calendar, the rooms and the people at the made-up Microsoft 365: hours by the clocks of the people, events made once, and guests who are told. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, DESK, EDDIE, INVOICES, MIA, microsoftWorld, OTTO } from './microsoft-world.ts'

const w = microsoftWorld()
const [BERLIN, NEW_YORK] = ['room-berlin@fabrikam.test', 'room-new-york@fabrikam.test']
const OLIVIA = 'owner@acme.test'
const busy = (person: string, start: string, end: string, more: JsonObject = {}) => w.tell('meeting', { person, subject: 'Customer', start, end, ...more })
const free = async (input: JsonObject): Promise<string[]> => (await w.out('find-free-times', { minutes: 60, zone: 'Europe/Berlin', people: [MIA], ...input })).map((one: any) => `${one.from.slice(0, 16)} ${one.until.slice(0, 16)} ${one.minutes}`)
/** What lies in a calendar over there: that of a person by the first name, and others by their address. */
const there = (whose: string): any[] => w.state().calendars[whose] ?? []
const mails = (whose: string): any[] => w.state().mailboxes[whose]?.inbox ?? []
const lost = new TypeError('The line broke.')
const meeting = { title: 'Planning', from: '2027-03-24T10:00:00+01:00', until: '2027-03-24T11:00:00+01:00', guests: [EDDIE], zone: 'Europe/Berlin' }
const at = (event: any): string => `${event.from} ${event.until}`
/** The requests of a kind, with their paths below the mailbox. */
const asked = (method: string): string[] => w.asked.filter((one) => one.startsWith(`${method} `)).map((one) => one.split('/v1.0')[1]!)

describe('free times', () => {
  const MONDAY = { from: '2027-03-22T00:00:00+01:00', until: '2027-03-23T00:00:00+01:00', dayFrom: '09:00', dayUntil: '17:00' }
  test('are those of all together, and of a room', async () => {
    await busy('mia', '2027-03-22T10:00:00', '2027-03-22T11:30:00')
    await busy('eddie', '2027-03-22T11:00:00', '2027-03-22T12:00:00', { show_as: 'tentative' })
    await busy('eddie', '2027-03-22T15:30:00', '2027-03-22T16:30:00', { show_as: 'oof' })
    await busy('eddie', '2027-03-22T13:00:00', '2027-03-22T14:00:00', { show_as: 'free' })
    await busy('adam', '2027-03-22T09:00:00', '2027-03-22T17:00:00', { show_as: 'workingElsewhere' })
    expect(await free({ ...MONDAY, people: [MIA, EDDIE, ADAM] })).toEqual(['2027-03-22T09:00 2027-03-22T10:00 60', '2027-03-22T12:00 2027-03-22T15:30 210'])
    expect(await free({ ...MONDAY, people: [MIA, EDDIE], minutes: 240 })).toEqual([])
    expect(await free({ ...MONDAY, people: ['EDITOR@acme.test'], minutes: 30 })).toEqual(['2027-03-22T09:00 2027-03-22T11:00 120', '2027-03-22T12:00 2027-03-22T15:30 210', '2027-03-22T16:30 2027-03-22T17:00 30'])
    await busy('olivia', '2027-03-22T09:00:00', '2027-03-22T16:00:00', { attendees: [BERLIN] })
    expect(await free({ ...MONDAY, people: [MIA, BERLIN] })).toEqual(['2027-03-22T16:00 2027-03-22T17:00 60'])
  })
  test('are none only because nobody can see a calendar', async () => {
    expect(await w.ask('find-free-times', { ...MONDAY, people: [MIA, 'nobody@acme.test'], minutes: 60, zone: 'UTC' })).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining('nobody@acme.test: Unable to resolve e-mail address') })
    // whoever shows nothing to others has an entry without a word about it, and one that is left out is no yes either
    for (const value of [[{ scheduleId: EDDIE, availabilityView: '', scheduleItems: [] }], []]) {
      w.onTheWay(async () => Response.json({ value }))
      expect(await w.ask('find-free-times', { ...MONDAY, people: [EDDIE], minutes: 60, zone: 'UTC' })).toMatchObject({ kind: 'refused', message: expect.stringContaining(`${EDDIE}: this account may not see when they are busy`) })
    }
  })
  test('of somebody who shows only the half hours', async () => {
    w.onTheWay(async () => Response.json({ value: [{ scheduleId: EDDIE, availabilityView: '0021400' }] }))
    expect(await free({ from: '2027-03-22T09:00:00+01:00', until: '2027-03-22T12:20:00+01:00', people: [EDDIE], minutes: 30 })).toEqual(['2027-03-22T09:00 2027-03-22T10:00 60', '2027-03-22T11:30 2027-03-22T12:20 50'])
  })
  test('leave out the weekend unless it is named, and hold the night in which the clock goes forward', async () => {
    const week = { from: '2027-03-26T00:00:00+01:00', until: '2027-03-30T00:00:00+02:00' }
    expect(await free(week)).toEqual(['2027-03-26T00:00 2027-03-27T00:00 1440', '2027-03-29T00:00 2027-03-30T00:00 1440'])
    expect(await free({ ...week, days: ['sunday'], dayFrom: '01:00', dayUntil: '04:00' })).toEqual(['2027-03-28T01:00 2027-03-28T04:00 120'])
  })
  test('before and after the summer begins, of people here and of a room in New York', async () => {
    // New York changes two weeks before Berlin: there it is 6 hours earlier, 5 in between, and 6 again
    await busy('eddie', '2027-03-23T15:00:00', '2027-03-23T16:00:00', { attendees: [NEW_YORK] })
    await busy('eddie', '2027-03-30T15:00:00', '2027-03-30T16:00:00', { attendees: [NEW_YORK] })
    const hours = { zone: 'America/New_York', dayFrom: '09:00', dayUntil: '12:00', people: [MIA, EDDIE, NEW_YORK] }
    expect(await free({ ...hours, from: '2027-03-23T00:00:00-04:00', until: '2027-03-24T00:00:00-04:00' })).toEqual(['2027-03-23T09:00 2027-03-23T10:00 60', '2027-03-23T11:00 2027-03-23T12:00 60'])
    expect(await free({ ...hours, from: '2027-03-30T00:00:00-04:00', until: '2027-03-31T00:00:00-04:00' })).toEqual(['2027-03-30T10:00 2027-03-30T12:00 120'])
  })
  test('of many people and a long time are asked for in parts that Microsoft takes', async () => {
    const people = Array.from({ length: 45 }, (_, n) => `person-${n}@acme.test`)
    const bodies: any[] = []
    w.onTheWay(async ([, , { body }]) => {
      const { schedules } = JSON.parse(String(body))
      bodies.push(JSON.parse(String(body)))
      return Response.json({ value: schedules.map((scheduleId: string) => ({ scheduleId, availabilityView: '0', scheduleItems: scheduleId === people[44] ? [{ status: 'busy', start: { dateTime: '2027-04-01T00:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2027-06-19T00:00:00.0000000', timeZone: 'UTC' } }] : [] })) })
    })
    expect(await free({ zone: 'UTC', people, from: '2027-04-01T00:00:00Z', until: '2027-06-30T00:00:00Z', minutes: 7 * 1440, days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] })).toEqual(['2027-06-19T00:00 2027-06-30T00:00 15840'])
    expect(bodies.map(({ schedules, startTime, endTime }) => [schedules.length, startTime.dateTime, endTime.dateTime].join(' ')).sort()).toEqual(
      [20, 20, 5].flatMap((count) => [`${count} 2027-04-01T00:00:00 2027-05-31T00:00:00`, `${count} 2027-05-31T00:00:00 2027-06-30T00:00:00`]).sort(),
    )
  })
  test('need only the right to see when people are busy, also for a program, which looks in the name of its mailbox', async () => {
    await w.signIn('mia', [], 'Calendars.ReadBasic')
    expect(await free(MONDAY)).toEqual(['2027-03-22T09:00 2027-03-22T17:00 480'])
    expect(asked('POST')).toEqual(['/me/calendar/getSchedule'])
    await w.asProgram([DESK], 'Calendars.ReadBasic.All')
    expect(await free({ ...MONDAY, mailbox: DESK })).toEqual(['2027-03-22T09:00 2027-03-22T17:00 480'])
    expect(asked('POST')[1]).toBe(`/users/${encodeURIComponent(DESK)}/calendar/getSchedule`)
    expect(await w.ask('find-free-times', { ...MONDAY, people: [MIA], minutes: 60, zone: 'UTC', mailbox: INVOICES })).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
  })
  test('a wrong question is refused with what is wrong', async () => {
    for (const [more, says] of [
      [{ until: MONDAY.from }, '"until" is not later than "from".'], [{ zone: 'Berlin' }, '"Berlin" is no time zone.'], [{ dayFrom: '9 am' }, '"dayFrom" is a time of the day'],
      [{ dayFrom: '12:00', dayUntil: '09:00' }, '"dayUntil" is not later than "dayFrom".'], [{ until: '2028-01-01T00:00:00Z' }, 'at most 90 days'],
    ] as Array<[JsonObject, string]>) expect(await w.ask('find-free-times', { people: [MIA], minutes: 60, zone: 'UTC', ...MONDAY, ...more })).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining(says) })
    expect(w.asked).toEqual([])
  })
})

describe('events', () => {
  const week = { from: '2027-03-22T00:00:00+01:00', until: '2027-04-05T00:00:00+02:00' }
  test('stand in the order of time by the clock of whoever made them, each date of a series by itself', async () => {
    await busy('mia', '2027-03-22T09:00:00', '2027-03-22T09:15:00', { subject: 'Stand-up', weekly: ['monday'] })
    await busy('mia', '2027-03-26T00:00:00', '2027-03-27T00:00:00', { subject: 'Fair', all_day: true })
    await busy('adam', '2027-03-24T09:00:00', '2027-03-24T10:00:00', { subject: 'Call', attendees: ['mia', NEW_YORK], zone: 'Eastern Standard Time', private: true })
    const events = await w.out('find-events', week)
    expect(events.map((one: any) => `${one.title} ${at(one)}`)).toEqual([
      'Stand-up 2027-03-22T09:00:00+01:00 2027-03-22T09:15:00+01:00', 'Call 2027-03-24T09:00:00-04:00 2027-03-24T10:00:00-04:00', 'Fair 2027-03-26T00:00:00+01:00 2027-03-27T00:00:00+01:00', 'Stand-up 2027-03-29T09:00:00+02:00 2027-03-29T09:15:00+02:00',
    ])
    expect(events.map(({ isAllDay, isRepeated, isPrivate }: any) => [isAllDay, isRepeated, isPrivate])).toEqual([[false, true, false], [false, false, true], [true, false, false], [false, true, false]])
    expect(events[0].series).toBe(events[3].series)
    expect(events[1]).toMatchObject({ organizer: ADAM, guests: [{ mail: MIA, answer: 'open', isRoom: false }, { mail: NEW_YORK, answer: 'open', isRoom: true }] })
  })
  test('are found by words in all that people see of them, and one that was cancelled is left out', async () => {
    const { event } = await w.out('make-event', { ...meeting, text: 'About the paper & <ink>.', where: 'Room 4' })
    await w.out('make-event', { ...meeting, title: 'Lunch', guests: [ADAM] })
    const found = async (words: string) => (await w.out('find-events', { ...week, words })).map((one: any) => one.title)
    for (const words of ['planning', 'PAPER ink', '<ink>', 'room 4', 'eddie', 'editor@acme.test paper']) expect(await found(words)).toEqual(['Planning'])
    expect(await found('member')).toEqual(['Planning', 'Lunch'])
    expect(await found('paper lunch')).toEqual([])
    await w.signIn('eddie')
    expect(await found('planning')).toEqual(['Planning'])
    await w.signIn('mia')
    await w.done('cancel-event', { event })
    expect(await found('')).toEqual(['Lunch'])
    await w.signIn('eddie')
    // it still stands in the calendar of the guest, and says there that it was cancelled
    const [left] = there('eddie')
    expect(await found('')).toEqual([])
    expect(await w.out('read-event', { event: left.id })).toMatchObject({ title: 'Canceled: Planning', isCancelled: true })
  })
  test('more than a page of them come once each, and no more than were asked for', async () => {
    for (let n = 0; n < 30; n++) await busy('mia', `2027-03-${String(22 + (n % 3)).padStart(2, '0')}T${String(8 + Math.floor(n / 3)).padStart(2, '0')}:00:00`, `2027-03-${String(22 + (n % 3)).padStart(2, '0')}T${String(8 + Math.floor(n / 3)).padStart(2, '0')}:30:00`, { subject: `Number ${n}` })
    w.apps.fault({ fault: 'small_pages', service: 'microsoft', size: 7, times: 50 })
    const all = await w.out('find-events', week)
    expect(new Set(all.map((one: any) => one.event)).size).toBe(30)
    const some = await w.done('find-events', week, { operation: { app: 'microsoft-365', action: 'find-events', version: '1', limit: 12 } })
    expect((some.output as unknown[]).length).toBe(12)
    expect(some.more).toBe(true)
  })
  test('a wrong time is refused before anybody is asked', async () => {
    for (const [more, says] of [[{ until: week.from }, 'not later'], [{ until: '2033-01-01T00:00:00Z' }, 'at most five years'], [{ from: 'soon' }, '']] as Array<[JsonObject, string]>) expect(await w.ask('find-events', { ...week, ...more })).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining(says) })
    expect(w.asked).toEqual([])
  })
  test('of a shared mailbox and of a colleague: only of a listed one, and only when it is open to this person', async () => {
    await busy(INVOICES, '2027-03-24T09:00:00', '2027-03-24T10:00:00', { subject: 'Month end' })
    expect((await w.out('find-events', { ...week, mailbox: INVOICES })).map((one: any) => one.title)).toEqual(['Month end'])
    expect(await w.ask('find-events', { ...week, mailbox: EDDIE })).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
    await w.signIn('mia', [EDDIE])
    expect(await w.ask('find-events', { ...week, mailbox: EDDIE })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    await w.signIn('mia', [INVOICES], 'Calendars.ReadWrite')
    expect(await w.ask('find-events', { ...week, mailbox: INVOICES })).toMatchObject({ kind: 'not_sent', code: 'right_missing', message: expect.stringContaining('Read the calendars of shared mailboxes') })
  })
})

describe('a new event', () => {
  test('invites its guests and its room, and has a link to Teams that does not stand in its text', async () => {
    const { output, notes } = await w.done('make-event', { ...meeting, guests: [EDDIE, OTTO], rooms: [BERLIN], isMeeting: true, text: 'Bring 2 < 3\n- the plan' })
    expect(output).toMatchObject({ title: 'Planning', from: meeting.from, until: meeting.until, isAllDay: false, text: 'Bring 2 < 3\n- the plan', organizer: MIA, meeting: expect.stringContaining('https://teams.microsoft.com/l/meetup-join/'), where: BERLIN, isRepeated: false, isCancelled: false })
    expect((output as any).guests.map((one: any) => [one.mail, one.isRoom])).toEqual([[EDDIE, false], [OTTO, false], [BERLIN, true]])
    expect(notes).toEqual(['A room says by itself whether it is free. Read the event again in a moment to see its answer.'])
    expect(there('eddie')).toMatchObject([{ subject: 'Planning', zone: 'W. Europe Standard Time', start: '2027-03-24T09:00:00.000Z' }])
    expect(there(BERLIN)).toHaveLength(1)
    expect(mails('eddie').map(({ subject }) => subject)).toEqual(['Planning'])
    expect(w.state().invitations_to_outside.map(({ to }: any) => to)).toEqual([OTTO])
  })
  test('in a room that is taken is made, and the room says no', async () => {
    await busy('adam', '2027-03-24T10:30:00', '2027-03-24T12:00:00', { attendees: [BERLIN] })
    const { event } = await w.out('make-event', { ...meeting, rooms: [BERLIN] })
    expect((await w.out('read-event', { event })).guests.map((one: any) => [one.mail, one.answer])).toEqual([[EDDIE, 'open'], [BERLIN, 'no']])
  })
  test('the answers of the guests can be read', async () => {
    const { event } = await w.out('make-event', { ...meeting, guests: [EDDIE, ADAM, OLIVIA] })
    const ical = there('mia')[0].ical
    await w.tell('respond', { person: 'eddie', ical, answer: 'accept' })
    await w.tell('respond', { person: 'adam', ical, answer: 'decline' })
    await w.tell('respond', { person: 'olivia', ical, answer: 'tentativelyAccept' })
    expect((await w.out('read-event', { event })).guests.map((one: any) => one.answer)).toEqual(['yes', 'no', 'maybe'])
  })
  test('of whole days ends with the last of them, however the end is written', async () => {
    const days = { title: 'Fair', isAllDay: true, zone: 'Europe/Berlin' }
    for (const [from, until, last] of [['2027-03-27T00:00:00+01:00', '2027-03-29T00:00:00+02:00', '29'], ['2027-03-27T09:00:00+01:00', '2027-03-28T17:00:00+02:00', '29'], ['2027-03-27T00:00:00+01:00', '2027-03-27T00:00:00+01:00', '28']]) {
      expect(await w.out('make-event', { ...days, from, until })).toMatchObject({ isAllDay: true, from: '2027-03-27T00:00:00+01:00', until: `2027-03-${last}T00:00:00+0${last === '29' ? 2 : 1}:00` })
    }
  })
  test('over the night in which the clock goes forward, and in the hour that comes twice in autumn', async () => {
    const night = await w.out('make-event', { title: 'Night', from: '2027-03-28T01:30:00+01:00', until: '2027-03-28T03:30:00+02:00', zone: 'Europe/Berlin' })
    expect(at(night)).toBe('2027-03-28T01:30:00+01:00 2027-03-28T03:30:00+02:00')
    // 02:30 is there twice on this night: once in summer time and once an hour later
    for (const [from, until, start] of [['2027-10-31T02:30:00+02:00', '2027-10-31T02:45:00+02:00', '2027-10-31T00:30:00.000Z'], ['2027-10-31T02:30:00+01:00', '2027-10-31T03:00:00+01:00', '2027-10-31T01:30:00.000Z']]) {
      const made = await w.out('make-event', { title: 'Twice', from, until, zone: 'Europe/Berlin' })
      expect([Date.parse(made.from), Date.parse(made.until)]).toEqual([Date.parse(from!), Date.parse(until!)])
      expect(there('mia').at(-1).start).toBe(start)
    }
  })
  test('of a series keeps its hour by the clock of its zone', async () => {
    const starts = async (every: string, more: JsonObject = {}, until = '2029-04-01T00:00:00Z') => {
      await w.signIn('mia')
      const { event } = await w.out('make-event', { title: `Every ${every}`, from: '2027-03-25T10:00:00+01:00', until: '2027-03-25T10:30:00+01:00', zone: 'Europe/Berlin', every, ...more })
      const found = (await w.out('find-events', { from: '2027-03-22T00:00:00Z', until, words: `every ${every}` })).filter((one: any) => one.title === `Every ${every}`)
      expect(found.every((one: any) => one.series === event && one.isRepeated)).toBe(true)
      return found.map((one: any) => one.from.slice(0, 22).replace(':00:00', ''))
    }
    const soon = '2027-04-10T00:00:00Z'
    expect(await starts('day', { lastDay: '2027-03-29' })).toEqual(['2027-03-25T10+01', '2027-03-26T10+01', '2027-03-27T10+01', '2027-03-28T10+02', '2027-03-29T10+02'])
    expect(await starts('work-day', { lastDay: '2027-03-30' })).toEqual(['2027-03-25T10+01', '2027-03-26T10+01', '2027-03-29T10+02', '2027-03-30T10+02'])
    expect(await starts('week', {}, soon)).toEqual(['2027-03-25T10+01', '2027-04-01T10+02', '2027-04-08T10+02'])
    expect(await starts('two-weeks', {}, soon)).toEqual(['2027-03-25T10+01', '2027-04-08T10+02'])
    expect(await starts('month', { lastDay: '2027-05-25' })).toEqual(['2027-03-25T10+01', '2027-04-25T10+02', '2027-05-25T10+02'])
    expect(await starts('year')).toEqual(['2027-03-25T10+01', '2028-03-25T10+01', '2029-03-25T10+02'])
  })
  test('by the clock of a place that Windows calls otherwise', async () => {
    const india = await w.out('make-event', { title: 'Pune', from: '2027-03-25T10:00:00+05:30', until: '2027-03-25T11:00:00+05:30', zone: 'Asia/Calcutta', every: 'week' })
    expect(at(india)).toBe('2027-03-25T10:00:00+05:30 2027-03-25T11:00:00+05:30')
    expect(there('mia').at(-1)).toMatchObject({ zone: 'India Standard Time' })
  })
  test('is refused with what is wrong, and nobody is asked', async () => {
    for (const [more, says] of [
      [{ until: '2027-03-24T09:00:00+01:00' }, 'would end before it begins'], [{ until: meeting.from }, 'would end before it begins'], [{ zone: 'Berlin' }, '"Berlin" is no time zone'], [{ every: 'week', zone: null }, 'Say in "zone" by whose clock the series goes'],
      [{ isAllDay: true, zone: '' }, 'by whose clock these days begin'], [{ lastDay: '2027-04-01' }, '"lastDay" is for an event that is repeated'], [{ every: 'week', lastDay: '2027-03-01' }, '"lastDay" is before the first event'],
      [{ guests: Array.from({ length: 200 }, (_, n) => `p${n}@acme.test`), rooms: [BERLIN] }, 'at most 200 guests'],
    ] as Array<[JsonObject, string]>) expect(await w.ask('make-event', { ...meeting, ...more })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining(says) })
    expect(w.asked).toEqual([])
  })
  test('whose answer was lost is there once, and its guests got one invitation', async () => {
    expect(await w.broken('make-event', async () => ({ ...meeting, rooms: [BERLIN], isMeeting: true }), (output, where) => {
      expect([there('mia').length, there('eddie').length, mails('eddie').length, output.title, output.meeting !== null], where).toEqual([1, 1, 1, 'Planning', true])
    })).toBe(2)
    // the next try looks first, and does not ask for it again: nobody knows how long Outlook remembers the number of a call
    let asked = 0
    expect(await w.lost('make-event', { ...meeting, title: 'Looked up' }, async () => { asked = w.asked.length })).toMatchObject({ kind: 'done', output: { title: 'Looked up' } })
    expect(w.asked.slice(asked).filter((one) => one.startsWith('POST'))).toEqual([])
  }, 30_000)
  test('that Outlook says is there already is looked up, and one that somebody has deleted meanwhile is not made again by itself', async () => {
    let isThere = true
    w.onTheWay(async ([method], send) => {
      if (method !== 'POST') return isThere ? send() : Response.json({ value: [] })
      await send()
      return Response.json({ error: { code: 'ErrorDuplicateTransactionId', message: 'Your request can\'t be completed. The TransactionId is already in use.' } }, { status: 409 })
    })
    expect(await w.out('make-event', meeting)).toMatchObject({ title: 'Planning' })
    isThere = false
    expect(await w.ask('make-event', meeting)).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('Somebody may have deleted it') })
  })
  test('whose link Teams has not made yet says so', async () => {
    w.onTheWay(async (_, send) => {
      const answer = await send()
      return Response.json({ ...((await answer.json()) as object), onlineMeeting: null }, { status: answer.status })
    })
    const { output, notes } = await w.done('make-event', { ...meeting, isMeeting: true })
    expect(output).toMatchObject({ meeting: null })
    expect(notes).toEqual([expect.stringContaining('Teams still makes the link')])
    expect(w.asked.map((one) => one.split(' ')[0])).toEqual(['POST', 'GET'])
  })
  test('in a shared mailbox is that of the mailbox, for a person and for a program', async () => {
    await w.out('make-event', { ...meeting, mailbox: INVOICES })
    expect(there(INVOICES)).toMatchObject([{ subject: 'Planning', organizer: INVOICES }])
    expect(there('mia')).toEqual([])
    await w.asProgram([DESK], 'Calendars.ReadWrite')
    const { event, organizer } = await w.out('make-event', { ...meeting, mailbox: DESK })
    expect(organizer).toBe(DESK)
    expect((await w.out('change-event', { event, title: 'Other', mailbox: DESK })).title).toBe('Other')
    expect(await w.ask('make-event', { ...meeting, mailbox: INVOICES })).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
    expect(there(INVOICES)).toHaveLength(1)
  })
})

describe('a change of an event', () => {
  test('moves it as long as it was, keeps what nobody named, and every guest stays with the own kind', async () => {
    const { event } = await w.out('make-event', { ...meeting, guests: [EDDIE], rooms: [BERLIN], isMeeting: true, text: 'Bring the plan.' })
    const moved = await w.out('change-event', { event, from: '2027-03-29T10:00:00+02:00', addGuests: [ADAM, 'EDITOR@acme.test'] })
    expect(moved).toMatchObject({ event, title: 'Planning', from: '2027-03-29T10:00:00+02:00', until: '2027-03-29T11:00:00+02:00', text: 'Bring the plan.', where: BERLIN, meeting: expect.stringContaining('teams.microsoft.com') })
    expect(moved.guests.map((one: any) => [one.mail, one.isRoom])).toEqual([[EDDIE, false], [BERLIN, true], [ADAM, false]])
    expect(there('adam')).toHaveLength(1)
    expect((await w.out('change-event', { event, until: '2027-03-29T12:00:00+02:00' })).until).toBe('2027-03-29T12:00:00+02:00')
    const without = await w.out('change-event', { event, removeGuests: [EDDIE], rooms: [NEW_YORK] })
    expect(without.guests.map((one: any) => one.mail)).toEqual([ADAM, NEW_YORK])
    expect(without.where).toBe(NEW_YORK)
    expect(there(BERLIN)).toEqual([])
    expect((await w.out('change-event', { event, rooms: [], where: 'At Otto' }))).toMatchObject({ where: 'At Otto', guests: [{ mail: ADAM }] })
  })
  test('of the text leaves the part of Teams with the link where it is', async () => {
    const { event, meeting: link } = await w.out('make-event', { ...meeting, isMeeting: true, text: 'Old.' })
    expect(await w.out('change-event', { event, text: 'New <text>\nwith two lines' })).toMatchObject({ text: 'New <text>\nwith two lines', meeting: link })
    expect(await w.out('change-event', { event, text: '' })).toMatchObject({ text: '', meeting: link })
  })
  test('that changes nothing tells nobody', async () => {
    const { event } = await w.out('make-event', { ...meeting, text: 'As it is.', rooms: [BERLIN] })
    const before = mails('eddie').length
    await w.done('change-event', { event, title: 'Planning', from: '2027-03-24T09:00:00Z', text: 'As it is.', addGuests: [EDDIE], removeGuests: [ADAM], rooms: [BERLIN] })
    expect(asked('PATCH')).toEqual([])
    expect(mails('eddie')).toHaveLength(before)
    expect(await w.ask('change-event', { event })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: 'Say what to change.' })
  })
  test('that somebody else has made since the agent read it is not written over, and one that comes in between is looked at again', async () => {
    const { event } = await w.out('make-event', meeting)
    const { version } = await w.ask('read-event', { event }) as any
    await w.out('change-event', { event, title: 'Of somebody else' })
    expect(await w.ask('change-event', { event, title: 'Mine' }, { expectVersion: version })).toMatchObject({ kind: 'refused', code: 'version_changed' })
    let isFirst = true
    const versions: Array<string | null> = []
    w.onTheWay(async ([method, , init], send) => {
      if (method === 'PATCH') versions.push(new Headers(init.headers).get('if-match'))
      if (method === 'PATCH' && isFirst) {
        isFirst = false
        return Response.json({ error: { code: 'ErrorIrresolvableConflict', message: 'The change key does not match.' } }, { status: 412 })
      }
      return send()
    })
    expect((await w.out('change-event', { event, title: 'Mine' })).title).toBe('Mine')
    expect(versions).toEqual([expect.stringMatching(/^W\/"/), expect.stringMatching(/^W\/"/)])
    w.onTheWay(async ([method], send) => (method === 'PATCH' ? Response.json({ error: { code: 'ErrorIrresolvableConflict', message: 'The change key does not match.' } }, { status: 412 }) : send()))
    expect(await w.ask('change-event', { event, title: 'Again' })).toMatchObject({ kind: 'refused', code: 'version_changed' })
  })
  test('of one date of a series leaves the others', async () => {
    await w.out('make-event', { ...meeting, every: 'week' })
    const dates = async () => (await w.out('find-events', { from: '2027-03-22T00:00:00Z', until: '2027-04-10T00:00:00Z' })) as any[]
    const [, second] = await dates()
    await w.out('change-event', { event: second.event, from: '2027-03-31T15:00:00+02:00' })
    expect((await dates()).map((one) => one.from)).toEqual(['2027-03-24T10:00:00+01:00', '2027-03-31T15:00:00+02:00', '2027-04-07T10:00:00+02:00'])
    await w.done('cancel-event', { event: second.event })
    expect((await dates()).map((one) => one.from)).toEqual(['2027-03-24T10:00:00+01:00', '2027-04-07T10:00:00+02:00'])
    // the number of the series changes all of it
    await w.out('change-event', { event: second.series, title: 'Weekly' })
    expect((await dates()).map((one) => one.title)).toEqual(['Weekly', 'Weekly'])
  })
  test('of a whole series changes its hours, and never takes away the dates before another day', async () => {
    const { event } = await w.out('make-event', { ...meeting, every: 'week' })
    const from = async () => (await w.out('find-events', { from: '2027-03-22T00:00:00Z', until: '2027-04-10T00:00:00Z' })).map((one: any) => one.from.slice(0, 16))
    await w.out('change-event', { event, from: '2027-03-24T15:00:00+01:00' })
    expect(await from()).toEqual(['2027-03-24T15:00', '2027-03-31T15:00', '2027-04-07T15:00'])
    expect(await w.ask('change-event', { event, from: '2027-03-31T16:00:00+02:00' })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringContaining('it began on 2027-03-24') })
    w.onTheWay(async ([method], send) => {
      const answer = await send()
      return method === 'GET' ? Response.json({ ...((await answer.json()) as object), originalStartTimeZone: 'tzone://Microsoft/Custom' }) : answer
    })
    expect(await w.ask('change-event', { event, from: '2027-03-24T14:30:00Z' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('can only be changed there') })
    expect(asked('PATCH')).toHaveLength(1)
  })
  test('of whole days stays one of whole days', async () => {
    const { event } = await w.out('make-event', { title: 'Fair', isAllDay: true, zone: 'Europe/Berlin', from: '2027-03-25T00:00:00+01:00', until: '2027-03-27T00:00:00+01:00' })
    expect(await w.out('change-event', { event, from: '2027-03-30T00:00:00+02:00' })).toMatchObject({ isAllDay: true, from: '2027-03-30T00:00:00+02:00', until: '2027-04-01T00:00:00+02:00' })
  })
  test('is only for whoever has invited', async () => {
    await busy('adam', '2027-03-24T09:00:00', '2027-03-24T10:00:00', { attendees: ['mia'] })
    const [{ id: event }] = there('mia')
    for (const [action, more, says] of [['change-event', { title: 'Mine' }, `Only whoever invites can change this event: ${ADAM}.`], ['cancel-event', {}, `Only whoever invites can cancel this event: ${ADAM}.`]] as Array<[string, JsonObject, string]>) {
      expect(await w.ask(action, { event, ...more })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: says })
    }
    expect(asked('PATCH').concat(asked('POST'), asked('DELETE'))).toEqual([])
  })
  test('whose answer was lost is made once', async () => {
    expect(await w.broken('change-event', async () => ({ event: (await w.out('make-event', meeting)).event, from: '2027-03-25T10:00:00+01:00', addGuests: [ADAM] }), (output, where) => {
      expect([at(output), output.guests.length, there('adam').length, mails('eddie').length], where).toEqual(['2027-03-25T10:00:00+01:00 2027-03-25T11:00:00+01:00', 2, 1, 2])
    })).toBeGreaterThan(3)
  }, 30_000)
})

describe('a cancelled event', () => {
  test('tells the guests why, and gives the room free', async () => {
    const { event } = await w.out('make-event', { ...meeting, rooms: [BERLIN] })
    await w.done('cancel-event', { event, message: 'Eddie is ill.' })
    expect(there('mia')).toEqual([])
    expect(there(BERLIN)).toEqual([])
    expect(there('eddie')).toMatchObject([{ cancelled: true }])
    expect(mails('eddie').map(({ subject }) => subject)).toContain('Canceled: Planning')
    expect(await w.ask('cancel-event', { event })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
  test('without guests is deleted', async () => {
    const { event } = await w.out('make-event', { ...meeting, guests: [] })
    await w.done('cancel-event', { event })
    expect(asked('DELETE')).toHaveLength(1)
    expect(there('mia')).toEqual([])
  })
  test('that somebody has moved since the agent read it stays', async () => {
    const { event } = await w.out('make-event', meeting)
    const { version } = await w.ask('read-event', { event }) as any
    await w.out('change-event', { event, title: 'Important now' })
    expect(await w.ask('cancel-event', { event }, { expectVersion: version })).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect(there('mia')).toHaveLength(1)
  })
  test('whose answer was lost is cancelled once', async () => {
    for (const guests of [[EDDIE], []]) {
      expect(await w.broken('cancel-event', async () => ({ event: (await w.out('make-event', { ...meeting, guests })).event }), (_, where) => {
        expect([there('mia').length, mails('eddie').filter(({ subject }) => subject.startsWith('Canceled')).length], where).toEqual([0, guests.length])
      })).toBeGreaterThan(3)
    }
  }, 30_000)
})

describe('rooms and people', () => {
  test('rooms by their words and seats', async () => {
    const names = async (input: JsonObject) => (await w.out('find-rooms', input)).map((one: any) => one.name)
    expect(await names({})).toEqual(['Berlin', 'New York'])
    expect(await names({ seats: 5 })).toEqual(['Berlin'])
    expect(await names({ words: 'york house' })).toEqual(['New York'])
    expect(await names({ words: 'york', seats: 5 })).toEqual([])
  })
  test('people by a name in any order and by the beginning of an address, whatever signs stand in it', async () => {
    const names = async (words: string) => (await w.out('find-people', { words })).map((one: any) => one.name)
    expect(await names('member mia')).toEqual(['Mia Member'])
    expect(await names('admin@')).toEqual(['Adam Admin'])
    expect(await names('"Mia" & "Member"')).toEqual(['Mia Member'])
    expect(await names('mia" OR "displayName:adam')).toEqual([])
    expect(await w.ask('find-people', { words: '"&"' })).toMatchObject({ kind: 'refused', code: 'bad_input' })
  })
  test('a program needs the rights by which a list of all people is given', async () => {
    await w.asProgram([], 'User.Read.All', 'Place.Read.All')
    expect((await w.out('find-people', { words: 'mia' })).map((one: any) => one.mail)).toEqual([MIA])
    expect(await w.out('find-rooms', {})).toHaveLength(2)
    await w.asProgram([], 'User.ReadBasic.All')
    expect(await w.ask('find-people', { words: 'mia' })).toMatchObject({ kind: 'refused', code: 'not_allowed', message: expect.stringContaining('User.Read.All') })
  })
})

test('a line that breaks while something is read is asked again, and too many calls wait as long as Microsoft says', async () => {
  const { event } = await w.out('make-event', meeting)
  let isFirst = true
  w.onTheWay(async (_, send) => {
    if (!isFirst) return send()
    isFirst = false
    throw lost
  })
  expect((await w.out('read-event', { event })).title).toBe('Planning')
  w.onTheWay(async () => Response.json({ error: { code: 'ApplicationThrottled', message: 'Too many.' } }, { status: 429, headers: { 'retry-after': '120' } }))
  expect(await w.ask('read-event', { event })).toMatchObject({ kind: 'refused', code: 'too_many_calls' })
})
