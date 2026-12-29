/** The calendar and the contacts at the made-up Google Workspace: free hours by the clocks of the people, events made once, and guests who are told. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, EDDIE, googleWorld, MIA } from './google-world.ts'

const w = googleWorld()
const busy = (person: string, start: string, end: string, more: JsonObject = {}) => w.tell('event', { person, summary: 'Customer', start, end, zone: 'Europe/Berlin', ...more })
const free = async (input: JsonObject): Promise<string[]> => (await w.out('find-free-times', { minutes: 60, zone: 'Europe/Berlin', people: [MIA], ...input })).map((one: any) => `${one.from.slice(0, 16)} ${one.until.slice(0, 16)} ${one.minutes}`)
/** The events of a calendar, as its owner sees them over there. */
const eventsOf = async (mail: string): Promise<any[]> => (await w.google.call(await w.google.asService(mail, 'calendar.events'), 'GET', 'www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&showDeleted=true&timeMin=2027-01-01T00:00:00Z&timeMax=2028-01-01T00:00:00Z')).body.items
const lost = new TypeError('The line broke.')
const meeting = { title: 'Planning', from: '2027-03-24T10:00:00+01:00', until: '2027-03-24T11:00:00+01:00', guests: [EDDIE] }

describe('free times', () => {
  const MONDAY = { from: '2027-03-22T00:00:00+01:00', until: '2027-03-23T00:00:00+01:00', dayFrom: '09:00', dayUntil: '17:00' }
  test('are those of all together', async () => {
    await busy('mia', '2027-03-22T10:00:00', '2027-03-22T11:30:00')
    await busy('eddie', '2027-03-22T11:00:00', '2027-03-22T12:00:00')
    await busy('eddie', '2027-03-22T15:30:00', '2027-03-22T16:30:00')
    await busy('eddie', '2027-03-22T13:00:00', '2027-03-22T14:00:00', { free: true })
    expect(await free({ ...MONDAY, people: [MIA, EDDIE, ADAM] })).toEqual(['2027-03-22T09:00 2027-03-22T10:00 60', '2027-03-22T12:00 2027-03-22T15:30 210'])
    expect(await free({ ...MONDAY, people: [MIA, EDDIE], minutes: 240 })).toEqual([])
    expect(await free({ ...MONDAY, people: ['EDITOR@acme.test'], minutes: 30 })).toEqual(['2027-03-22T09:00 2027-03-22T11:00 120', '2027-03-22T12:00 2027-03-22T15:30 210', '2027-03-22T16:30 2027-03-22T17:00 30'])
  })
  test('are none only because nobody can see a calendar', async () => {
    for (const people of [[MIA, 'nobody@acme.test'], [MIA, 'gina@globex.test']]) {
      expect(await w.ask('find-free-times', { people, minutes: 60, zone: 'UTC', from: MONDAY.from, until: MONDAY.until })).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining(`${people[1]}: there is no such calendar`) })
    }
  })
  test('leave out the weekend unless it is named, and a day of whole hours goes on into the next', async () => {
    const week = { from: '2027-03-26T00:00:00+01:00', until: '2027-03-30T00:00:00+02:00' }
    expect(await free(week)).toEqual(['2027-03-26T00:00 2027-03-27T00:00 1440', '2027-03-29T00:00 2027-03-30T00:00 1440'])
    // the Sunday on which the clock goes forward has 23 hours
    expect(await free({ ...week, days: ['saturday', 'sunday'] })).toEqual(['2027-03-27T00:00 2027-03-29T00:00 2820'])
    expect(await free({ ...week, days: ['sunday'], dayFrom: '01:00', dayUntil: '04:00' })).toEqual(['2027-03-28T01:00 2027-03-28T04:00 120'])
  })
  test('hold the hours by the clock of the zone that is asked for', async () => {
    expect(await free({ ...MONDAY, zone: 'America/New_York', from: '2027-03-22T00:00:00Z', until: '2027-03-23T00:00:00Z' })).toEqual(['2027-03-22T09:00 2027-03-22T17:00 480'])
  })
  test('a wrong question is refused with what is wrong', async () => {
    for (const [more, says] of [
      [{ until: MONDAY.from }, '"until" is not later than "from".'], [{ zone: 'Berlin' }, '"Berlin" is no time zone. Write one such as "Europe/Berlin".'], [{ dayFrom: '9 am' }, '"dayFrom" is a time of the day, such as "09:30".'], [{ dayFrom: '25:00' }, '"dayFrom" is a time'],
      [{ dayFrom: '12:00', dayUntil: '09:00' }, '"dayUntil" is not later than "dayFrom".'], [{ until: '2028-01-01T00:00:00Z' }, 'at most 90 days'], [{ people: ['mia'] }, ''],
    ] as Array<[JsonObject, string]>) expect(await w.ask('find-free-times', { people: [MIA], minutes: 60, zone: 'UTC', ...MONDAY, ...more })).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining(says) })
    expect(w.asked).toEqual([])
  })
})

describe('an event', () => {
  test('is made with its guests, who are told, and with a link to meet', async () => {
    const made = await w.out('make-event', { ...meeting, text: 'a < b & c\n<b>not bold</b>', where: 'Room 4', isMeeting: true })
    expect(made).toMatchObject({ title: 'Planning', from: '2027-03-24T10:00:00+01:00', until: '2027-03-24T11:00:00+01:00', where: 'Room 4', text: 'a < b & c\n<b>not bold</b>', organizer: MIA, meeting: expect.stringMatching(/^https:\/\/meet\.google\.com\//), isCancelled: false })
    const [there] = await eventsOf(EDDIE)
    expect([there.summary, there.organizer.email]).toEqual(['Planning', MIA])
    const { messages } = (await w.google.call(await w.google.asService(EDDIE, 'gmail.modify'), 'GET', 'gmail.googleapis.com/gmail/v1/users/me/messages')).body
    expect(messages.length).toBe(1)
    await w.tell('answer_event', { person: 'eddie', event: made.event, answer: 'declined', comment: 'On holiday' })
    expect((await w.out('read-event', { event: made.event })).guests).toEqual([expect.objectContaining({ mail: EDDIE, answer: 'no' })])
  })
  test.each([['before it arrives', false], ['after it was done', true]] as const)('is there once, although the line breaks %s', async (_, isDone) => {
    const { call } = w.callOf('make-event', meeting)
    // three times in one call, and then nobody is there any more
    w.onTheWay(async ([method], send) => {
      if (method === 'GET') return send()
      if (isDone) await send()
      throw lost
    })
    expect((await w.connector.write(call)).kind).toBe('not_known')
    w.onTheWay((_, send) => send())
    const second = await w.connector.write(call)
    expect(second).toMatchObject({ kind: 'done', output: { title: 'Planning', guests: [{ mail: EDDIE }] } })
    expect(await w.connector.write(call)).toMatchObject({ kind: 'done', output: (second as any).output })
    expect((await eventsOf(MIA)).length).toBe(1)
    // and one that somebody has cancelled since is not there again
    await w.tell('change_event', { event: (second as any).output.event, cancel: true })
    expect(await w.connector.write(call)).toMatchObject({ kind: 'not_sent', message: 'This event was made, and somebody has cancelled it since.' })
    expect((await eventsOf(MIA)).filter((one) => one.status !== 'cancelled')).toEqual([])
  }, 30_000)
  test('of whole days, of a series, and one over the night in which the clock goes forward', async () => {
    expect(await w.out('make-event', { title: 'Fair', from: '2027-04-01T00:00:00+02:00', until: '2027-04-03T00:00:00+02:00', isAllDay: true, zone: 'Europe/Berlin' })).toMatchObject({ isAllDay: true, from: '2027-04-01T00:00:00+02:00', until: '2027-04-03T00:00:00+02:00' })
    expect(await w.out('make-event', { title: 'One day', from: '2027-04-05T09:00:00+02:00', until: '2027-04-05T09:00:00+02:00', isAllDay: true, zone: 'Europe/Berlin' })).toMatchObject({ until: '2027-04-06T00:00:00+02:00' })
    expect(await w.ask('make-event', { ...meeting, until: meeting.from })).toMatchObject({ kind: 'not_sent', message: 'The event would end before it begins.' })
    const series = await w.out('make-event', { title: 'Weekly', from: '2027-03-22T09:00:00+01:00', until: '2027-03-22T10:00:00+01:00', zone: 'Europe/Berlin', every: 'week', lastDay: '2027-04-05' })
    expect(series.isRepeated).toBeTrue()
    // at nine by the clock of the wall before and after the change
    const found = await w.out('find-events', { from: '2027-03-22T00:00:00+01:00', until: '2027-05-01T00:00:00+02:00', words: 'Weekly' })
    expect(found.map((one: any) => one.from)).toEqual(['2027-03-22T09:00:00+01:00', '2027-03-29T09:00:00+02:00', '2027-04-05T09:00:00+02:00'])
    expect(found.every((one: any) => one.series === series.event && one.isRepeated)).toBeTrue()
    // a whole series changes its hours, and never takes away the dates before another day
    await w.out('change-event', { event: series.event, from: '2027-03-22T11:00:00+01:00' })
    expect((await w.out('find-events', { from: '2027-03-22T00:00:00+01:00', until: '2027-05-01T00:00:00+02:00', words: 'Weekly' })).map((one: any) => one.from)).toEqual(['2027-03-22T11:00:00+01:00', '2027-03-29T11:00:00+02:00', '2027-04-05T11:00:00+02:00'])
    expect(await w.ask('change-event', { event: series.event, from: '2027-03-29T12:00:00+02:00' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('it began on 2027-03-22') })
    expect(await w.ask('make-event', { ...meeting, lastDay: '2027-04-05' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('Say in "every" how often.') })
    expect((await w.out('make-event', { title: 'Work days', from: '2027-05-03T09:00:00+02:00', until: '2027-05-03T09:15:00+02:00', zone: 'Europe/Berlin', every: 'work-day' })).isRepeated).toBeTrue()
    expect((await w.out('find-events', { from: '2027-05-03T00:00:00+02:00', until: '2027-05-10T00:00:00+02:00' })).length).toBe(5)
  })
  test('is moved as long as it was, keeps what nobody named, and every guest stays', async () => {
    const { event } = await w.out('make-event', { ...meeting, text: 'Agenda' })
    await w.tell('answer_event', { person: 'eddie', event, answer: 'accepted' })
    const { version } = await w.done('read-event', { event })
    const moved = await w.done('change-event', { event, from: '2027-03-24T15:00:00+01:00', addGuests: [ADAM, 'EDITOR@acme.test'] }, { expectVersion: version })
    expect(moved.output).toMatchObject({ until: '2027-03-24T16:00:00+01:00', text: 'Agenda', guests: [{ mail: EDDIE }, { mail: ADAM }] })
    expect(await w.out('change-event', { event, removeGuests: [EDDIE], where: '', title: 'Smaller' })).toMatchObject({ title: 'Smaller', guests: [{ mail: ADAM }] })
    expect(await w.ask('change-event', { event })).toMatchObject({ kind: 'not_sent', message: 'Say what to change.' })
    // what is there already is no change, and nobody is told again
    w.asked.length = 0
    await w.out('change-event', { event, title: 'Smaller' })
    expect(w.asked.filter((one) => !one.startsWith('GET'))).toEqual([])
  })
  test('that somebody else has changed since is not changed with what the agent has read before', async () => {
    const { event } = await w.out('make-event', meeting)
    const { version } = await w.done('read-event', { event })
    w.later(1_000)
    await w.tell('change_event', { event, summary: 'Other' })
    for (const [action, input] of [['change-event', { event, title: 'Mine' }], ['cancel-event', { event }]] as const) expect(await w.ask(action, input, { expectVersion: version })).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect(await w.out('read-event', { event })).toMatchObject({ title: 'Other', isCancelled: false })
    // without a version it takes the newest, also when somebody is faster in between
    let isFirst = true
    w.onTheWay(async ([method], send) => {
      if (method === 'PATCH' && isFirst) { isFirst = false; await w.tell('change_event', { event, summary: 'Faster' }) }
      return send()
    })
    expect(await w.out('change-event', { event, addGuests: [ADAM] })).toMatchObject({ title: 'Faster', guests: [{ mail: EDDIE }, { mail: ADAM }] })
  })
  test('is cancelled once, and the guests hear it', async () => {
    const { event } = await w.out('make-event', meeting)
    const { version } = await w.done('read-event', { event })
    const { call } = w.callOf('cancel-event', { event })
    w.onTheWay(async ([method], send) => {
      if (method === 'GET') return send()
      await send()
      throw lost
    })
    let known: JsonObject | null = null
    const again = () => w.connector.write({ ...call, expectVersion: version, memory: { known, write: async (value) => { known = value } } })
    expect((await again()).kind).toMatch(/^(not_known|done)$/)
    w.onTheWay((_, send) => send())
    expect(await again()).toMatchObject({ kind: 'done' })
    expect((await eventsOf(EDDIE)).filter((one) => one.status !== 'cancelled')).toEqual([])
    expect(await w.ask('read-event', { event })).toMatchObject({ kind: 'done', output: { event, isCancelled: true, isPrivate: false, from: null, until: null } })
    expect(await w.ask('change-event', { event, title: 'x' })).toMatchObject({ kind: 'not_sent', message: 'This event was cancelled.' })
    expect((await w.done('cancel-event', { event })).notes).toEqual(['This event was cancelled before.'])
  }, 30_000)
})

describe('the calendar of somebody else', () => {
  test('shows only that they are busy, unless they share it, and cannot be written into', async () => {
    await busy('eddie', '2027-03-24T10:00:00', '2027-03-24T11:00:00', { summary: 'Doctor' })
    const day = { from: '2027-03-24T00:00:00+01:00', until: '2027-03-25T00:00:00+01:00', calendar: EDDIE }
    const seen = await w.ask('find-events', day)
    expect(JSON.stringify(seen)).not.toContain('Doctor')
    await w.tell('share_calendar', { person: 'eddie', with: 'mia', role: 'reader' })
    expect((await w.out('find-events', day)).map((one: any) => [one.title, one.isPrivate])).toEqual([['Doctor', false]])
    expect(await w.ask('make-event', { ...meeting, calendar: EDDIE })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    await w.tell('share_calendar', { person: 'eddie', with: 'mia', role: 'writer' })
    expect(await w.out('make-event', { ...meeting, guests: [], calendar: EDDIE })).toMatchObject({ organizer: EDDIE })
    expect(await w.ask('find-events', { ...day, calendar: 'nobody@acme.test' })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
  test('whoever is only invited cannot move it', async () => {
    const { id } = await busy('eddie', '2027-03-24T10:00:00', '2027-03-24T11:00:00', { guests: ['mia'] })
    expect((await w.ask('change-event', { event: id, from: '2027-03-24T12:00:00+01:00' })).kind).toBe('refused')
  })
})

describe('people', () => {
  test('of the company first and the own contacts after them, each once, also a contact of just now', async () => {
    await w.tell('contact', { person: 'mia', name: 'Eddie at home', email: EDDIE })
    await w.tell('contact', { person: 'mia', name: 'Eduard Customer', email: 'eduard@northwind.test', phone: '+49 30 123', company: 'Northwind' })
    const found = await w.out('find-people', { words: 'ed' })
    expect(found.map((one: any) => [one.name, one.mails[0], one.isColleague])).toEqual([['Eddie Editor', EDDIE, true], ['Eduard Customer', 'eduard@northwind.test', false]])
    expect(await w.out('find-people', { words: 'zzz' })).toEqual([])
  })
})
