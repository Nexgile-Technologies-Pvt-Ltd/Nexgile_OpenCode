/** The calendars and rooms of the made-up Microsoft 365 (BAS-3, #1982). The documents are named in `infra/dev/fake-apps/microsoft/calendar.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { graphOf, refusal } from './graph-help.ts'
import { notRefused, startApp, type TestApp, type Wrong } from './help.ts'

const BERLIN = 'W. Europe Standard Time'
const NEW_YORK = 'Eastern Standard Time'
let apps: FakeApps
let app: TestApp
beforeAll(async () => {
  apps = await startFakeApps({ port: 0 })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
const { asPerson, asApp, call } = graphOf(() => apps)
let mia = ''
beforeEach(async () => {
  apps.reset()
  app.seen.length = 0
  app.answers = null
  mia = await asPerson('mia', 'Calendars.ReadWrite')
})
const at = (dateTime: string, timeZone = BERLIN) => ({ dateTime, timeZone })
const people = (...addresses: string[]) => addresses.map(address => ({ emailAddress: { address }, type: address.startsWith('room-') ? 'resource' : 'required' }))
const get = (path: string, headers?: Record<string, string>, access = mia) => call(access, 'GET', path, undefined, headers)
const post = (path: string, body?: unknown, headers?: Record<string, string>, access = mia) => call(access, 'POST', path, body, headers)
const make = (more: Record<string, unknown> = {}, headers?: Record<string, string>) => post('/me/events', { subject: 'Review', start: at('2027-01-12T10:00:00'), end: at('2027-01-12T11:00:00'), ...more }, headers)
const meeting = (input: Record<string, unknown>) => apps.do('microsoft', 'meeting', { person: 'adam', subject: 'taken', start: '2027-01-12T10:00:00', end: '2027-01-12T11:00:00', ...input }) as Promise<any>
const calendar = (of: string) => (apps.state('microsoft').calendars[of] ?? []) as any[]
const inbox = (of: string) => (apps.state('microsoft').mailboxes[of]?.inbox ?? []) as any[]

describe('a meeting', () => {
  it('is made, invites everybody, and is there for each with an id of their own', async () => {
    const made = await make({ body: { contentType: 'html', content: '<p>Bring the <b>numbers</b></p>' }, location: { displayName: 'Berlin', locationEmailAddress: 'room-berlin@fabrikam.test' }, attendees: people('admin@acme.test', 'otto@northwind.test', 'room-berlin@fabrikam.test') }, { prefer: `outlook.timezone="${BERLIN}"` })
    expect(made).toMatchObject({ status: 201, body: { subject: 'Review', isOrganizer: true, start: { dateTime: '2027-01-12T10:00:00.0000000', timeZone: BERLIN }, originalStartTimeZone: BERLIN, organizer: { emailAddress: { address: 'member@acme.test' } }, type: 'singleInstance', showAs: 'busy' } })
    const adam = calendar('adam')[0]
    expect(adam).toMatchObject({ ical: made.body.iCalUId, show_as: 'tentative', start: '2027-01-12T09:00:00.000Z' })
    expect(adam.id).not.toBe(made.body.id)
    expect(inbox('adam')).toMatchObject([{ subject: 'Review', type: 'eventMessageRequest', from: 'member@acme.test' }])
    expect(apps.state('microsoft').invitations_to_outside).toMatchObject([{ to: 'otto@northwind.test', what: 'meetingRequest' }])
    // The room said yes by itself
    expect(calendar('room-berlin@fabrikam.test')).toMatchObject([{ show_as: 'busy' }])
    expect((await get(`/me/events/${made.body.id}`)).body.attendees.map((a: any) => [a.emailAddress.address, a.status.response])).toEqual([['admin@acme.test', 'none'], ['otto@northwind.test', 'none'], ['room-berlin@fabrikam.test', 'accepted']])
    expect(inbox('mia')).toMatchObject([{ subject: 'Accepted: Review', type: 'eventMessageResponse', from: 'room-berlin@fabrikam.test' }])
    // As a mail it says what it is
    const reader = await asPerson('adam', 'Mail.Read')
    expect((await get('/me/messages', {}, reader)).body.value[0]).toMatchObject({ '@odata.type': '#microsoft.graph.eventMessageRequest', meetingMessageType: 'meetingRequest', startDateTime: { dateTime: '2027-01-12T09:00:00.0000000', timeZone: 'UTC' } })
    const [asked] = (await get('/me/messages?$select=id', {}, reader)).body.value
    expect((await get(`/me/messages/${asked.id}?$expand=microsoft.graph.eventMessage/event($select=originalStartTimeZone)`, {}, reader)).body.event).toMatchObject({ originalStartTimeZone: BERLIN })
  })

  it('that is made again with the same transactionId is the one that is there', async () => {
    apps.fault({ fault: 'lost_answer', service: 'microsoft', path: '/events' })
    await expect(make({ transactionId: 't-1', attendees: people('admin@acme.test') })).rejects.toThrow()
    const again = await make({ transactionId: 't-1', attendees: people('admin@acme.test') })
    expect([again.status, again.body.transactionId]).toEqual([200, 't-1'])
    expect(calendar('mia')).toHaveLength(1)
    expect(inbox('adam')).toHaveLength(1)
    expect((await make({ transactionId: 't-2' })).status).toBe(201)
    expect(calendar('mia')).toHaveLength(2)
  })

  it('in a room that is taken is made, and the room says no', async () => {
    await meeting({ person: 'room-berlin@fabrikam.test' })
    const { id } = (await make({ start: at('2027-01-12T10:30:00'), attendees: people('room-berlin@fabrikam.test', 'room-new-york@fabrikam.test') })).body
    expect((await get(`/me/events/${id}`)).body.attendees.map((a: any) => a.status.response)).toEqual(['declined', 'accepted'])
    expect(inbox('mia').map(m => m.subject)).toEqual(['Declined: Review', 'Accepted: Review'])
    // Moved to a free hour, the room says yes
    await call(mia, 'PATCH', `/me/events/${id}`, { start: at('2027-01-12T11:00:00'), end: at('2027-01-12T12:00:00') })
    expect((await get(`/me/events/${id}`)).body.attendees.map((a: any) => a.status.response)).toEqual(['accepted', 'accepted'])
  })

  it('is changed and cancelled by the organizer only; an attendee answers', async () => {
    const { id, iCalUId, '@odata.etag': etag } = (await make({ attendees: people('admin@acme.test', 'editor@acme.test') })).body
    const adam = await asPerson('adam', 'Calendars.ReadWrite')
    const [his] = (await get('/me/events', {}, adam)).body.value
    expect(his).toMatchObject({ isOrganizer: false, iCalUId, transactionId: null, responseStatus: { response: 'notResponded' } })
    expect(await refusal(post(`/me/events/${his.id}/cancel`, {}, {}, adam))).toEqual([400, 'ErrorInvalidRequest'])
    expect(await refusal(call(adam, 'PATCH', `/me/events/${his.id}`, { start: at('2027-01-13T10:00:00') }))).toEqual([400, 'ErrorInvalidRequest'])
    expect((await call(adam, 'PATCH', `/me/events/${his.id}`, { showAs: 'free' })).body.showAs).toBe('free')
    expect((await post(`/me/events/${his.id}/accept`, { comment: 'yes!' }, {}, adam)).status).toBe(202)
    expect(await refusal(post(`/me/events/${id}/accept`, {}))).toEqual([400, 'ErrorInvalidRequest'])
    await apps.do('microsoft', 'respond', { person: 'eddie', ical: iCalUId, answer: 'decline' })
    expect(calendar('eddie')).toEqual([])
    expect((await get(`/me/events/${id}`)).body.attendees.map((a: any) => a.status.response)).toEqual(['accepted', 'declined'])
    expect(inbox('mia').map(m => m.subject)).toEqual(['Accepted: Review', 'Declined: Review'])
    expect(await refusal(call(mia, 'PATCH', `/me/events/${id}`, { subject: 'x' }, { 'if-match': etag }))).toEqual([412, 'ErrorIrresolvableConflict'])
    await call(mia, 'PATCH', `/me/events/${id}`, { subject: 'Review 2', attendees: people('admin@acme.test', 'viewer@acme.test') })
    expect(inbox('adam').map(m => m.subject)).toEqual(['Review', 'Updated: Review 2'])
    expect(inbox('eddie').at(-1).subject).toBe('Canceled: Review 2')
    expect(inbox('victor')).toHaveLength(1)
    expect((await post(`/me/events/${id}/cancel`, { Comment: 'sorry' })).status).toBe(202)
    expect(calendar('mia')).toEqual([])
    expect(calendar('adam')).toMatchObject([{ cancelled: true, subject: 'Canceled: Review 2' }])
    expect(inbox('adam').at(-1).text).toContain('sorry')
    expect(await refusal(get(`/me/events/${id}`))).toEqual([404, 'ErrorItemNotFound'])
  })

  it('is refused with an unknown zone, an end before the start, half a day as a whole one, and an unknown field', async () => {
    expect(await refusal(make({ start: at('2027-01-12T10:00:00', 'Middle-earth') }))).toEqual([400, 'TimeZoneNotSupportedException'])
    expect(await refusal(make({ end: at('2027-01-12T09:00:00') }))).toEqual([400, 'ErrorCalendarEndDateIsEarlierThanStartDate'])
    expect(await refusal(make({ isAllDay: true }))).toEqual([400, 'ErrorInvalidRequest'])
    expect((await make({ isAllDay: true, start: at('2027-01-12T00:00:00'), end: at('2027-01-13T00:00:00') })).body).toMatchObject({ isAllDay: true, start: { dateTime: '2027-01-12T00:00:00.0000000' } })
    expect(await refusal(make({ title: 'x' }))).toEqual([400, 'RequestBodyRead'])
    expect(await refusal(make({ start: undefined }))).toEqual([400, 'ErrorPropertyValidationFailure'])
    expect(await refusal(make({ start: at('tomorrow') }))).toEqual([400, 'ErrorInvalidRequest'])
    expect(await refusal(make({ attendees: people('Adam') }))).toEqual([400, 'ErrorInvalidRecipients'])
    expect(await refusal(make({ showAs: 'asleep' }))).toEqual([400, 'RequestBodyRead'])
    expect(await refusal(get('/me/events', { prefer: 'outlook.timezone="Middle-earth"' }))).toEqual([400, 'TimeZoneNotSupportedException'])
    expect(await refusal(get('/me/events/x'))).toEqual([400, 'ErrorInvalidIdMalformed'])
    expect(calendar('mia')).toHaveLength(1)
  })
})

describe('times', () => {
  it('over the change to summer time, and in a room of another zone', async () => {
    // In Berlin the clocks go from 2 to 3 on 28 March 2027; in New York on 14 March
    const { id } = (await make({ start: at('2027-03-28T01:30:00'), end: at('2027-03-28T03:30:00') })).body
    const utc = (await get(`/me/events/${id}`)).body
    expect([utc.start.dateTime, utc.end.dateTime]).toEqual(['2027-03-28T00:30:00.0000000', '2027-03-28T01:30:00.0000000'])
    const inNewYork = (await get(`/me/events/${id}`, { prefer: `outlook.timezone="${NEW_YORK}"` })).body
    expect(inNewYork.start).toEqual({ dateTime: '2027-03-27T20:30:00.0000000', timeZone: NEW_YORK })
    // 02:30 does not exist on that day
    const gap = (await make({ start: at('2027-03-28T02:30:00'), end: at('2027-03-28T04:00:00') }, { prefer: `outlook.timezone="${BERLIN}"` })).body
    expect(gap.start.dateTime).toBe('2027-03-28T03:30:00.0000000')
    // 02:30 comes twice on 31 October: the first one
    const twice = (await make({ start: at('2027-10-31T02:30:00', 'Europe/Berlin'), end: at('2027-10-31T04:00:00', 'Europe/Berlin') })).body
    expect(twice.start.dateTime).toBe('2027-10-31T00:30:00.0000000')
    const room = (await make({ start: at('2027-03-22T09:00:00', NEW_YORK), end: at('2027-03-22T10:00:00', NEW_YORK), attendees: people('room-new-york@fabrikam.test') }, { prefer: `outlook.timezone="${BERLIN}"` })).body
    // Five hours in this week, not six
    expect(room).toMatchObject({ start: { dateTime: '2027-03-22T14:00:00.0000000' }, originalStartTimeZone: NEW_YORK })
    expect((await make({ start: { dateTime: '2027-01-12T10:00:00Z', timeZone: BERLIN }, end: { dateTime: '2027-01-12T12:00:00+01:00', timeZone: BERLIN } })).body).toMatchObject({ start: { dateTime: '2027-01-12T10:00:00.0000000' }, end: { dateTime: '2027-01-12T11:00:00.0000000' } })
  })

  it('a weekly meeting stays at its hour when the clocks change, and one date can be moved or left out', async () => {
    const recurrence = { pattern: { type: 'weekly', interval: 1, daysOfWeek: ['monday'] }, range: { type: 'numbered', startDate: '2027-03-15', numberOfOccurrences: 4 } }
    const { id, type } = (await make({ start: at('2027-03-15T10:00:00'), end: at('2027-03-15T11:00:00'), recurrence, attendees: people('admin@acme.test') })).body
    expect(type).toBe('seriesMaster')
    const view = async (path = '/me/calendarView') => (await get(`${path}?startDateTime=2027-03-01T00:00:00Z&endDateTime=2027-05-01T00:00:00Z`)).body.value as any[]
    const dates = await view()
    expect(dates.map(d => d.start.dateTime.slice(0, 16))).toEqual(['2027-03-15T09:00', '2027-03-22T09:00', '2027-03-29T08:00', '2027-04-05T08:00'])
    expect(dates[1]).toMatchObject({ type: 'occurrence', seriesMasterId: id })
    const moved = await call(mia, 'PATCH', `/me/events/${dates[1].id}`, { start: at('2027-03-23T10:00:00'), end: at('2027-03-23T11:00:00') })
    expect(moved.body).toMatchObject({ type: 'exception', start: { dateTime: '2027-03-23T09:00:00.0000000' } })
    expect(await refusal(call(mia, 'PATCH', `/me/events/${dates[1].id}`, { start: at('2027-04-01T10:00:00'), end: at('2027-04-01T11:00:00') }))).toEqual([400, 'ErrorOccurrenceCrossingBoundary'])
    expect((await post(`/me/events/${dates[2].id}/cancel`, {})).status).toBe(202)
    expect((await view()).map(d => d.start.dateTime.slice(0, 10))).toEqual(['2027-03-15', '2027-03-23', '2027-04-05'])
    expect((await view(`/me/events/${id}/instances`)).length).toBe(3)
    const adam = await asPerson('adam', 'Calendars.Read')
    expect((await get('/me/calendarView?startDateTime=2027-03-01&endDateTime=2027-05-01', {}, adam)).body.value.map((d: any) => d.start.dateTime.slice(0, 10))).toEqual(['2027-03-15', '2027-03-23', '2027-04-05'])
    expect(await refusal(get('/me/calendarView'))).toEqual([400, 'ErrorInvalidParameter'])
    expect(await refusal(get(`/me/events/${dates[2].id}`))).toEqual([404, 'ErrorItemNotFound'])
    expect((await make({ recurrence: { pattern: { type: 'relativeMonthly', interval: 1, daysOfWeek: ['monday'], index: 'first' }, range: { type: 'noEnd', startDate: '2027-01-12' } } })).status).toBe(501)
  })
})

describe('a series of months and of years', () => {
  const pattern = (type: string, more: Record<string, unknown>, startDate: string, range: Record<string, unknown> = { type: 'noEnd' }) => ({ pattern: { type, interval: 1, ...more }, range: { startDate, recurrenceTimeZone: BERLIN, ...range } })
  const days = async (from: string, until: string) => (await get(`/me/calendarView?startDateTime=${from}T00:00:00Z&endDateTime=${until}T00:00:00Z&$orderby=start/dateTime`)).body.value.map((e: any) => e.start.dateTime.slice(0, 16))

  it('goes on the same day at the same hour, and on the last day of a short month', async () => {
    const made = await make({ start: at('2027-01-31T10:00:00'), end: at('2027-01-31T11:00:00'), recurrence: pattern('absoluteMonthly', { dayOfMonth: 31 }, '2027-01-31', { type: 'endDate', endDate: '2027-05-30' }) })
    expect(made.body.recurrence).toMatchObject({ pattern: { type: 'absoluteMonthly', dayOfMonth: 31 }, range: { type: 'endDate', endDate: '2027-05-30' } })
    expect(await days('2027-01-01', '2027-12-31')).toEqual(['2027-01-31T09:00', '2027-02-28T09:00', '2027-03-31T08:00', '2027-04-30T08:00'])
  })
  it('of years', async () => {
    await make({ start: at('2027-07-12T10:00:00'), end: at('2027-07-12T11:00:00'), recurrence: pattern('absoluteYearly', { dayOfMonth: 12, month: 7 }, '2027-07-12') })
    expect(await days('2027-01-01', '2029-12-31')).toEqual(['2027-07-12T08:00', '2028-07-12T08:00', '2029-07-12T08:00'])
  })
  it('is refused without its day, its month or the day of its start', async () => {
    const wrong = (recurrence: unknown) => refusal(make({ recurrence }))
    for (const one of [pattern('absoluteMonthly', {}, '2027-01-12'), pattern('absoluteYearly', { dayOfMonth: 12 }, '2027-01-12'), pattern('daily', {}, '2027-01-13'), { ...pattern('daily', {}, ''), range: { type: 'noEnd' } }]) expect(await wrong(one)).toEqual([400, 'ErrorPropertyValidationFailure'])
    expect(await wrong(pattern('daily', {}, '2027-01-12', { type: 'noEnd', recurrenceTimeZone: 'Berlin' }))).toEqual([400, 'TimeZoneNotSupportedException'])
    expect(calendar('mia')).toEqual([])
  })
})

it('a meeting of Teams says below its text how to join, and is no online meeting any more without that part', async () => {
  const { id, body, onlineMeeting } = (await make({ isOnlineMeeting: true, onlineMeetingProvider: 'teamsForBusiness', body: { contentType: 'text', content: 'Bring 2 < 3\nand more' } })).body
  expect(body.contentType).toBe('html')
  expect(body.content).toContain('Bring 2 &lt; 3<br>and more')
  expect(body.content).toContain('_'.repeat(80))
  expect(body.content).toContain(onlineMeeting.joinUrl)
  const kept = await call(mia, 'PATCH', `/me/events/${id}`, { body: { contentType: 'html', content: body.content.replace('Bring', 'Bring only') } })
  expect(kept.body).toMatchObject({ isOnlineMeeting: true, onlineMeeting })
  expect((await call(mia, 'PATCH', `/me/events/${id}`, { subject: 'Other' })).body.isOnlineMeeting).toBe(true)
  expect((await call(mia, 'PATCH', `/me/events/${id}`, { body: { contentType: 'html', content: 'Bring nothing' } })).body).toMatchObject({ isOnlineMeeting: false, onlineMeeting: null })
})

describe('free times', () => {
  const ask = (schedules: string[], more: Record<string, unknown> = {}, access = mia, headers = {}) => post('/me/calendar/getSchedule', { schedules, startTime: at('2027-01-12T09:00:00'), endTime: at('2027-01-12T13:00:00'), availabilityViewInterval: 60, ...more }, headers, access)

  it('of several people and a room, without what others do', async () => {
    await meeting({ subject: 'secret talk' })
    await meeting({ start: '2027-01-12T11:00:00', end: '2027-01-12T11:30:00', show_as: 'tentative' })
    await meeting({ person: 'eddie', start: '2027-01-12T09:00:00', end: '2027-01-12T12:00:00', show_as: 'oof' })
    await meeting({ person: 'eddie', start: '2027-01-12T12:00:00', end: '2027-01-12T13:00:00', show_as: 'free' })
    await meeting({ person: 'mia', subject: 'my own', attendees: ['room-berlin@fabrikam.test'] })
    const got = await ask(['admin@acme.test', 'editor@acme.test', 'member@acme.test', 'room-berlin@fabrikam.test', 'nobody@fabrikam.test'], {}, mia, { prefer: `outlook.timezone="${BERLIN}"` })
    expect(got.body.value.map((s: any) => s.availabilityView)).toEqual(['0210', '3330', '0200', '0200', ''])
    expect(got.body.value[0].scheduleItems[0]).toMatchObject({ status: 'busy', start: { dateTime: '2027-01-12T10:00:00.0000000', timeZone: BERLIN } })
    expect(got.text).not.toContain('secret talk')
    expect(got.body.value[2].scheduleItems[0].subject).toBe('my own')
    expect(got.body.value[4].error.responseCode).toBe('ErrorMailRecipientNotFound')
    expect(got.body.value[0].workingHours.timeZone.name).toBe(BERLIN)
  })

  it('is refused for more than 20, for 62 days, and for a wrong interval', async () => {
    expect(await refusal(ask(Array.from({ length: 21 }, (_x, i) => `p${i}@acme.test`)))).toEqual([400, 'ErrorInvalidRequest'])
    expect(await refusal(ask(['admin@acme.test'], { endTime: at('2027-03-15T09:00:00') }))).toEqual([400, 'ErrorFreeBusyTimeWindowTooBig'])
    expect(await refusal(ask(['admin@acme.test'], { endTime: at('2027-01-12T09:00:00') }))).toEqual([400, 'ErrorFreeBusyTimeWindowTooBig'])
    expect(await refusal(ask(['admin@acme.test'], { availabilityViewInterval: 4 }))).toEqual([400, 'ErrorInvalidMergedFreeBusyInterval'])
    expect(await refusal(ask([]))).toEqual([400, 'ErrorInvalidRequest'])
    expect((await ask(['admin@acme.test'], { availabilityViewInterval: undefined })).body.value[0].availabilityView).toHaveLength(8)
  })
})

describe('whose calendar', () => {
  it("another person's is closed; the app reads all, and sees no text with the basic right", async () => {
    await meeting({ subject: 'talk' })
    expect(await refusal(get('/users/admin@acme.test/events'))).toEqual([403, 'ErrorAccessDenied'])
    expect(await refusal(get('/users/admin@acme.test/events', {}, await asPerson('mia', 'Calendars.Read', 'Calendars.Read.Shared')))).toEqual([403, 'ErrorAccessDenied'])
    expect(await refusal(call(await asPerson('mia', 'Calendars.Read'), 'POST', '/me/events', {}))).toEqual([403, 'ErrorAccessDenied'])
    const all = await asApp('Calendars.ReadBasic.All')
    const [seen] = (await get('/users/admin@acme.test/events', {}, all)).body.value
    expect(seen.subject).toBe('talk')
    expect(seen.body).toBeUndefined()
    expect((await get('/users/admin@acme.test/events', {}, await asApp('Calendars.Read'))).body.value[0].body).toBeDefined()
  })

  it('rooms need a right of their own, and the settings of a mailbox name its zone', async () => {
    const access = await asApp('Place.Read.All', 'MailboxSettings.Read')
    const rooms = (await get('/places/microsoft.graph.room', {}, access)).body.value
    expect(rooms.map((r: any) => [r.displayName, r.emailAddress, r.capacity])).toEqual([['Berlin', 'room-berlin@fabrikam.test', 8], ['New York', 'room-new-york@fabrikam.test', 4]])
    expect((await get(`/places/${rooms[1].id}`, {}, access)).body.address.city).toBe('New York')
    expect((await get('/users/room-new-york@fabrikam.test/mailboxSettings', {}, access)).body.timeZone).toBe(NEW_YORK)
    expect((await get('/places/microsoft.graph.room')).status).toBe(403)
  })
})

describe('the search among the people', () => {
  const search = (text: string, headers: Record<string, string> = { ConsistencyLevel: 'eventual' }) => get(`/users?$search=${encodeURIComponent(text)}&$count=true&$orderby=displayName`, headers, reader)
  let reader = ''
  beforeEach(async () => void (reader = await asPerson('mia', 'User.ReadBasic.All')))
  it('finds words of a name from their beginning, and a mail address from its beginning', async () => {
    const names = async (text: string) => (await search(text)).body.value.map((one: any) => one.displayName)
    expect(await names('"displayName:mem"')).toEqual(['Gus Globex Member', 'Mia Member'])
    expect(await names('"displayName:member mia"')).toEqual(['Mia Member'])
    expect(await names('"displayName:ember"')).toEqual([])
    expect(await names('"displayName:xaver" OR "mail:admin@"')).toEqual(['Adam Admin'])
    expect((await search('"mail:admin@"')).body['@odata.count']).toBe(1)
  })
  it('is refused without the header, and without quotation marks', async () => {
    expect(await refusal(search('"displayName:mia"', {}))).toEqual([400, 'Request_UnsupportedQuery'])
    expect(await refusal(search('displayName:mia'))).toEqual([400, 'BadRequest'])
  })
})

it('tells an app that a meeting is new, was changed and is gone', async () => {
  app.answers = seen => new Response(new URL(`http://x${seen.path}`).searchParams.get('validationToken') ?? '', { headers: { 'content-type': 'text/plain' } })
  expect((await post('/subscriptions', { changeType: 'created,updated,deleted', notificationUrl: `${app.url}/n`, resource: '/me/events', expirationDateTime: new Date(Date.now() + 3_600_000).toISOString(), clientState: 's' })).status).toBe(201)
  const { id } = (await make()).body
  await call(mia, 'PATCH', `/me/events/${id}`, { subject: 'x' })
  await call(mia, 'DELETE', `/me/events/${id}`)
  await apps.settle()
  expect(app.seen.filter(s => s.body?.value).map(s => [s.body.value[0].changeType, s.body.value[0].resourceData['@odata.type'], s.body.value[0].resourceData.id])).toEqual(['created', 'updated', 'deleted'].map(kind => [kind, '#Microsoft.Graph.Event', id]))
})

it('says what is wrong in a call', async () => {
  const row = (what: string, fields: Record<string, unknown>, says: string): Wrong => [what, () => make(fields), 400, says]
  const series = (what: string, recurrence: unknown, says: string) => row(what, { recurrence }, says)
  const range = { type: 'noEnd', startDate: '2027-01-12' }
  const id = (await make()).body.id
  const places = await asApp('Place.Read.All')
  expect(await notRefused([
    row('a start that is a text', { start: '2027-01-12T10:00:00' }, "'start' is"),
    row('a text that is a text', { body: 'x' }, "'body' is"),
    series('a series of nothing', {}, "'recurrence' is"),
    series('every week on no day', { pattern: { type: 'weekly', interval: 1, daysOfWeek: [] }, range }, "'daysOfWeek' is required"),
    series('an end that is no day', { pattern: { type: 'daily', interval: 1 }, range: { ...range, type: 'endDate', endDate: 'soon' } }, "'endDate' is a date"),
    row('people that are a text', { attendees: 'adam' }, "'attendees' is a list"),
    row('501 people', { attendees: people(...Array.from({ length: 501 }, (_, i) => `p${i}@northwind.test`)) }, 'at most 500 attendees'),
    row('a person who is neither', { attendees: [{ ...people('admin@acme.test')[0], type: 'maybe' }] }, 'required, optional or resource'),
    ['a view from a day in words', () => get('/me/calendarView?startDateTime=yesterday&endDateTime=2027-01-12'), 400, "'startDateTime' is no date"],
    ['a view of six years', () => get('/me/calendarView?startDateTime=2027-01-01&endDateTime=2033-01-01'), 400, '1825 days'],
    ['the dates of a series without a time', () => get(`/me/events/${id}/instances`), 400, 'startDateTime and endDateTime are required'],
    ['a room that is not there', () => get('/places/room-paris@fabrikam.test', {}, places), 404, 'does not exist'],
  ])).toEqual([])
  expect(calendar('mia')).toHaveLength(1)
})
