/** The calendars of the made-up Google Workspace (BAS-3, #1982). The documents are named in `infra/dev/fake-apps/google/{calendar,channels}.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startFakeApps, type FakeApps } from '../../fake-apps.ts'
import { googleOf, refusal } from './google-help.ts'
import { notRefused, startApp, type TestApp, type Wrong } from './help.ts'

let apps: FakeApps
let app: TestApp
let ahead = 0
/** Monday, 5 October 2026, 08:00 in Berlin. The clocks change on 25 October. */
const START = Date.parse('2026-10-05T06:00:00Z')
let began = 0
beforeAll(async () => {
  apps = await startFakeApps({ port: 0, now: () => new Date(START + Date.now() - began + ahead) })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
const { asPerson, asService, call } = googleOf(() => apps, () => START + Date.now() - began + ahead)
let mia = ''
beforeEach(async () => {
  began = Date.now()
  ahead = 0
  apps.reset()
  app.seen.length = 0
  app.answers = null
  mia = await asPerson('mia', 'calendar')
})
const API = 'www.googleapis.com/calendar/v3'
const EVENTS = `${API}/calendars/primary/events`
const get = (rest = '', access = mia) => call(access, 'GET', `${EVENTS}${rest}`)
const post = (body: Record<string, unknown>, query = '', access = mia) => call(access, 'POST', `${EVENTS}${query}`, body)
const patch = (id: string, body: unknown, query = '', access = mia, headers?: Record<string, string>) => call(access, 'PATCH', `${EVENTS}/${id}${query}`, body, headers)
const remove = (id: string, query = '', access = mia) => call(access, 'DELETE', `${EVENTS}/${id}${query}`)
const berlin = (day: string, from: string, until: string) => ({ start: { dateTime: `${day}T${from}:00`, timeZone: 'Europe/Berlin' }, end: { dateTime: `${day}T${until}:00`, timeZone: 'Europe/Berlin' } })
const state = () => apps.state('google')
const starts = (got: { body: any }) => got.body.items.map((e: any) => e.start.dateTime ?? e.start.date)

describe('an event', () => {
  it('is made, found, changed in single fields, replaced and deleted', async () => {
    const made = await post({ summary: 'Budget 🧾', description: 'Q4', location: 'Room 3', ...berlin('2026-10-06', '10:00', '11:00'), extendedProperties: { private: { run: 'r-1' } } })
    expect(made).toMatchObject({ status: 200, body: { kind: 'calendar#event', status: 'confirmed', summary: 'Budget 🧾', start: { dateTime: '2026-10-06T10:00:00+02:00', timeZone: 'Europe/Berlin' }, organizer: { email: 'member@acme.test', self: true }, sequence: 0, reminders: { useDefault: true }, eventType: 'default' } })
    const { id } = made.body
    expect((await get(`/${id}?timeZone=America/New_York`)).body.start.dateTime).toBe('2026-10-06T04:00:00-04:00')
    // The mark of a run finds its event again after a crash
    expect((await get('?privateExtendedProperty=run%3Dr-1')).body.items.map((e: any) => e.id)).toEqual([id])
    expect((await get('?privateExtendedProperty=run%3Dr-2')).body.items).toEqual([])
    const changed = await patch(id, { location: 'Room 4' })
    expect(changed.body).toMatchObject({ summary: 'Budget 🧾', location: 'Room 4', sequence: 1, extendedProperties: { private: { run: 'r-1' } } })
    // PUT replaces everything
    const replaced = await call(mia, 'PUT', `${EVENTS}/${id}`, { summary: 'Other', ...berlin('2026-10-06', '12:00', '13:00') })
    expect(replaced.body.location).toBeUndefined()
    expect((await get('?q=other')).body.items).toHaveLength(1)
    expect((await get('?q=budget')).body.items).toHaveLength(0)
    expect((await remove(id)).status).toBe(204)
    expect(await refusal(remove(id))).toEqual([410, 'deleted'])
    expect((await get(`/${id}`)).body).toMatchObject({ id, status: 'cancelled' })
    expect((await get()).body.items).toEqual([])
    expect((await get('?showDeleted=true')).body.items).toHaveLength(1)
  })

  it('is refused without a start, with an empty time, without a zone, and with an id that was used', async () => {
    const no = (body: Record<string, unknown>, query = '') => refusal(post(body, query))
    const day = berlin('2026-10-06', '10:00', '11:00')
    expect(await no({ summary: 'x' })).toEqual([400, 'required'])
    expect(await no({ start: day.start })).toEqual([400, 'required'])
    expect(await no({ start: day.end, end: day.start })).toEqual([400, 'timeRangeEmpty'])
    expect(await no({ start: { dateTime: '2026-10-06T10:00:00' }, end: { dateTime: '2026-10-06T11:00:00' } })).toEqual([400, 'required'])
    expect(await no({ start: { dateTime: 'tomorrow' }, end: day.end })).toEqual([400, 'invalid'])
    expect(await no({ start: { date: '2026-10-06' }, end: day.end })).toEqual([400, 'invalid'])
    expect(await no({ start: { dateTime: '2026-10-06T10:00:00', timeZone: 'Berlin' }, end: day.end })).toEqual([400, 'invalid'])
    expect(await no({ ...day, attendees: [{ email: 'Eddie' }] })).toEqual([400, 'invalid'])
    expect(await no({ ...day, attendees: [{ displayName: 'Eddie' }] })).toEqual([400, 'required'])
    expect(await no({ ...day, title: 'x' })).toEqual([400, 'invalidArgument'])
    expect(await no({ ...day, id: 'NOT-BASE32' })).toEqual([400, 'invalid'])
    // An id of the app makes a second try harmless, and it is used up even when the event is gone
    expect((await post({ ...day, id: 'run4711' })).body.id).toBe('run4711')
    expect(await no({ ...day, id: 'run4711' })).toEqual([409, 'duplicate'])
    await remove('run4711')
    expect(await no({ ...day, id: 'run4711' })).toEqual([409, 'duplicate'])
    expect(await refusal(get('/nothing1'))).toEqual([404, 'notFound'])
  })

  it('is not changed with an old etag', async () => {
    const { id, etag } = (await post(berlin('2026-10-06', '10:00', '11:00'))).body
    expect((await patch(id, { summary: 'One' }, '', mia, { 'if-match': etag })).status).toBe(200)
    expect(await refusal(patch(id, { summary: 'Two' }, '', mia, { 'if-match': etag }))).toEqual([412, 'conditionNotMet'])
    expect((await get(`/${id}`)).body.summary).toBe('One')
  })

  it('has a video call only when the version of the data is named, and one only for the same request', async () => {
    const conferenceData = { createRequest: { requestId: 'r1', conferenceSolutionKey: { type: 'hangoutsMeet' } } }
    expect((await post({ ...berlin('2026-10-06', '10:00', '11:00'), conferenceData })).body.hangoutLink).toBeUndefined()
    const made = (await post({ ...berlin('2026-10-06', '10:00', '11:00'), conferenceData }, '?conferenceDataVersion=1')).body
    expect(made.hangoutLink).toMatch(/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/)
    expect((await patch(made.id, { conferenceData }, '?conferenceDataVersion=1')).body.hangoutLink).toBe(made.hangoutLink)
  })
})

describe('guests', () => {
  const eddie = 'editor@acme.test'
  const meeting = (query = '', more: Record<string, unknown> = {}) => post({ summary: 'Plan', ...berlin('2026-10-06', '10:00', '11:00'), attendees: [{ email: eddie }, { email: 'otto@northwind.test' }], ...more }, query)

  it('have the event with the same id, answer it, and cannot change it', async () => {
    const { id } = (await meeting()).body
    const asEddie = await asPerson('eddie', 'calendar.events')
    const seen = (await get(`/${id}`, asEddie)).body
    expect(seen.organizer).toEqual({ email: 'member@acme.test', displayName: 'Mia Member' })
    expect(seen.attendees).toEqual([{ email: eddie, displayName: 'Eddie Editor', responseStatus: 'needsAction', self: true }, { email: 'otto@northwind.test', displayName: 'Otto Outside', responseStatus: 'needsAction' }])
    expect(await refusal(patch(id, { summary: 'Mine' }, '', asEddie))).toEqual([403, 'forbiddenForNonOrganizer'])
    expect(await refusal(patch(id, { attendees: [{ email: eddie, responseStatus: 'accepted' }] }, '', asEddie))).toEqual([403, 'forbiddenForNonOrganizer'])
    const said = await patch(id, { attendeesOmitted: true, attendees: [{ email: eddie, responseStatus: 'accepted', comment: 'Yes' }], reminders: { useDefault: false } }, '', asEddie)
    expect(said.status).toBe(200)
    await apps.do('google', 'answer_event', { person: 'otto', event: id, answer: 'declined' })
    expect((await get(`/${id}`)).body.attendees.map((a: any) => a.responseStatus)).toEqual(['accepted', 'declined'])
    expect((await get(`/${id}`)).body.reminders).toEqual({ useDefault: true })
    // Another time asks everybody again
    expect((await patch(id, berlin('2026-10-07', '10:00', '11:00'))).body.attendees.map((a: any) => a.responseStatus)).toEqual(['needsAction', 'needsAction'])
    // Whoever deletes their copy says no; the others keep it
    expect((await remove(id, '', asEddie)).status).toBe(204)
    expect((await get('', asEddie)).body.items).toEqual([])
    expect((await get(`/${id}`)).body.attendees[0].responseStatus).toBe('declined')
    // The organizer changes the guests only as a whole list
    expect((await patch(id, { attendees: [{ email: 'viewer@acme.test' }] })).body.attendees).toHaveLength(1)
  })

  it('get a mail as the app says it: everybody, only those from outside, or nobody', async () => {
    await meeting()
    expect(state().calendar_mails.map((m: any) => m.to)).toEqual(['otto@northwind.test'])
    await meeting('?sendUpdates=none')
    expect(state().calendar_mails).toHaveLength(1)
    const { id } = (await meeting('?sendUpdates=all')).body
    expect(state().calendar_mails.slice(1).map((m: any) => [m.to, m.what])).toEqual([[eddie, 'invitation'], ['otto@northwind.test', 'invitation']])
    expect(state().mailboxes.eddie.messages[0]).toMatchObject({ subject: expect.stringContaining('Invitation: Plan'), files: ['invite.ics'] })
    await patch(id, { attendees: [{ email: eddie }] }, '?sendUpdates=all')
    expect(state().calendar_mails.slice(3).map((m: any) => [m.to, m.what])).toEqual([[eddie, 'update'], ['otto@northwind.test', 'cancellation']])
    await remove(id, '?sendUpdates=all')
    expect(state().calendar_mails.at(-1)).toMatchObject({ to: eddie, what: 'cancellation' })
    expect(await refusal(meeting('?sendUpdates=some'))).toEqual([400, 'invalid'])
  })

  it('may be rooms, which say at once whether they are free', async () => {
    const room = [{ email: 'c_berlin@resource.calendar.google.com' }]
    expect((await meeting('', { attendees: room })).body.attendees[0]).toMatchObject({ resource: true, responseStatus: 'accepted' })
    expect((await meeting('', { attendees: room })).body.attendees[0].responseStatus).toBe('declined')
    expect((await meeting('', { attendees: room, ...berlin('2026-10-06', '11:00', '12:00') })).body.attendees[0].responseStatus).toBe('accepted')
  })

  it('cannot be invited by the service account in its own name, but in the name of a person', async () => {
    const own = await asService(null, 'calendar')
    expect(await refusal(post({ ...berlin('2026-10-06', '10:00', '11:00'), attendees: [{ email: eddie }] }, '', own))).toEqual([403, 'forbiddenForServiceAccounts'])
    const forMia = await asService('member@acme.test', 'calendar')
    expect((await post({ ...berlin('2026-10-06', '10:00', '11:00'), attendees: [{ email: eddie }] }, '', forMia)).body.organizer.email).toBe('member@acme.test')
  })
})

describe('a series', () => {
  const weekly = (rule = 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=5') => post({ summary: 'Weekly', ...berlin('2026-10-05', '09:00', '09:30'), recurrence: [rule] })

  it('keeps its clock when the clocks change, and its dates have ids of their own', async () => {
    const { id } = (await weekly()).body
    const all = await get('?singleEvents=true&orderBy=startTime')
    expect(starts(all)).toEqual(['2026-10-05T09:00:00+02:00', '2026-10-12T09:00:00+02:00', '2026-10-19T09:00:00+02:00', '2026-10-26T09:00:00+01:00', '2026-11-02T09:00:00+01:00'])
    expect(all.body.items[3]).toMatchObject({ id: `${id}_20261026T080000Z`, recurringEventId: id, originalStartTime: { dateTime: '2026-10-26T09:00:00+01:00' } })
    expect((await get()).body.items).toMatchObject([{ id, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=5'] }])
    expect(starts(await get(`/${id}/instances?timeMin=2026-10-20T00:00:00Z&timeMax=2026-10-30T00:00:00Z`))).toEqual(['2026-10-26T09:00:00+01:00'])
    expect(await refusal(get('?orderBy=startTime'))).toEqual([400, 'invalid'])
  })

  it('has single dates that are moved or dropped, and stays as it is', async () => {
    const { id } = (await weekly()).body
    const second = `${id}_20261012T070000Z`
    expect((await patch(second, berlin('2026-10-13', '15:00', '16:00'))).body).toMatchObject({ id: second, start: { dateTime: '2026-10-13T15:00:00+02:00' }, originalStartTime: { dateTime: '2026-10-12T09:00:00+02:00' } })
    expect((await remove(`${id}_20261019T070000Z`)).status).toBe(204)
    expect(starts(await get('?singleEvents=true&orderBy=startTime'))).toEqual(['2026-10-05T09:00:00+02:00', '2026-10-13T15:00:00+02:00', '2026-10-26T09:00:00+01:00', '2026-11-02T09:00:00+01:00'])
    // Not taken apart, the list has the series and its exceptions, the dropped one too
    expect((await get()).body.items.map((e: any) => [e.id, e.status])).toEqual([[id, 'confirmed'], [second, 'confirmed'], [`${id}_20261019T070000Z`, 'cancelled']])
    expect(await refusal(get(`/${id}_20261020T070000Z`))).toEqual([404, 'notFound'])
    await remove(id)
    expect((await get('?singleEvents=true')).body.items).toEqual([])
  })

  it('follows the rules of calendars, and refuses what is none', async () => {
    const dates = async (rule: string | string[], first = '2026-10-05') => {
      apps.reset()
      mia = await asPerson('mia', 'calendar')
      await post({ start: { date: first }, end: { date: new Date(Date.parse(first) + 86_400_000).toISOString().slice(0, 10) }, recurrence: [rule].flat() })
      return starts(await get('?singleEvents=true&orderBy=startTime&timeMax=2028-12-31T00:00:00Z')).map((d: string) => d.slice(2))
    }
    expect(await dates('RRULE:FREQ=DAILY;INTERVAL=3;COUNT=3')).toEqual(['26-10-05', '26-10-08', '26-10-11'])
    expect(await dates('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20261021')).toEqual(['26-10-05', '26-10-07', '26-10-19', '26-10-21'])
    expect(await dates('RRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=3')).toEqual(['26-10-30', '26-11-27', '26-12-25'])
    expect(await dates('RRULE:FREQ=MONTHLY;COUNT=3', '2026-10-31')).toEqual(['26-10-31', '26-12-31', '27-01-31'])
    expect(await dates('RRULE:FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=3')).toEqual(['26-10-31', '26-11-30', '26-12-31'])
    expect(await dates('RRULE:FREQ=YEARLY;COUNT=2', '2028-02-29')).toEqual(['28-02-29'])
    expect(await dates(['RRULE:FREQ=DAILY;COUNT=3', 'EXDATE;VALUE=DATE:20261006', 'RDATE;VALUE=DATE:20261020'])).toEqual(['26-10-05', '26-10-07', '26-10-20'])
    for (const rule of ['RRULE:FREQ=SOMETIMES', 'RRULE:FREQ=DAILY;COUNT=2;UNTIL=20261010', 'FREQ=DAILY', 'RRULE:FREQ=DAILY;INTERVAL=0']) expect(await refusal(weekly(rule))).toEqual([400, 'invalid'])
    expect(await refusal(post({ start: { dateTime: '2026-10-05T09:00:00+02:00' }, end: { dateTime: '2026-10-05T10:00:00+02:00' }, recurrence: ['RRULE:FREQ=DAILY'] }))).toEqual([400, 'required'])
  })
})

describe('free times', () => {
  const free = (body: Record<string, unknown>, access = mia) => call(access, 'POST', `${API}/freeBusy`, body)
  const day = { timeMin: '2026-10-06T00:00:00+02:00', timeMax: '2026-10-07T00:00:00+02:00' }

  it('are asked for several people at once, and say nothing about what they do', async () => {
    await apps.do('google', 'event', { person: 'eddie', summary: 'Secret', start: '2026-10-06T10:00:00', end: '2026-10-06T11:00:00' })
    await apps.do('google', 'event', { person: 'eddie', start: '2026-10-06T10:30:00', end: '2026-10-06T12:00:00' })
    await apps.do('google', 'event', { person: 'eddie', start: '2026-10-06T14:00:00', end: '2026-10-06T15:00:00', free: true })
    await apps.do('google', 'event', { person: 'victor', start: '2026-10-05', end: '2026-10-08', guests: ['mia'] })
    const got = (await free({ ...day, timeZone: 'Europe/Berlin', items: [{ id: 'primary' }, { id: 'editor@acme.test' }, { id: 'nobody@acme.test' }, { id: 'accounting@fabrikam.test' }] })).body
    expect(got.calendars['editor@acme.test']).toEqual({ busy: [{ start: '2026-10-06T10:00:00+02:00', end: '2026-10-06T12:00:00+02:00' }] })
    expect(got.calendars.primary.busy).toEqual([{ start: '2026-10-06T00:00:00+02:00', end: '2026-10-07T00:00:00+02:00' }])
    // One that is not there has an error of its own beside the others
    expect(got.calendars['nobody@acme.test']).toEqual({ errors: [{ domain: 'global', reason: 'notFound' }], busy: [] })
    expect(got.groups).toEqual({ 'accounting@fabrikam.test': { calendars: ['member@acme.test', 'editor@acme.test'] } })
    expect((await free({ ...day, groupExpansionMax: 1, items: [{ id: 'accounting@fabrikam.test' }] })).body.groups['accounting@fabrikam.test'].errors[0].reason).toBe('groupTooBig')
    expect((await free({ ...day, items: [{ id: 'otto@northwind.test' }] })).body.calendars['otto@northwind.test'].errors[0].reason).toBe('notFound')
    // Whoever says no is free again
    const id = state().events.find((e: any) => e.organizer === 'viewer@acme.test').id
    await apps.do('google', 'answer_event', { person: 'mia', event: id, answer: 'declined' })
    expect((await free({ ...day, items: [{ id: 'primary' }] })).body.calendars.primary.busy).toEqual([])
    expect(await refusal(free({ timeMin: day.timeMax, timeMax: day.timeMin, items: [] }))).toEqual([400, 'timeRangeEmpty'])
    expect(await refusal(free({ timeMin: '2026-10-06T00:00:00', timeMax: day.timeMax, items: [] }))).toEqual([400, 'badRequest'])
    expect(await refusal(free({ timeMin: day.timeMin, timeMax: '2027-10-06T00:00:00Z', items: [] }))).toEqual([400, 'timeRangeTooLong'])
  })

  it('are all that others see of a calendar, until it is shared', async () => {
    const { id } = await apps.do('google', 'event', { person: 'eddie', summary: 'Doctor', start: '2026-10-06T10:00:00', end: '2026-10-06T11:00:00' })
    const his = (rest = '') => call(mia, 'GET', `${API}/calendars/editor@acme.test/events${rest}`)
    expect((await his()).body).toMatchObject({ accessRole: 'freeBusyReader', items: [{ id, visibility: 'private' }] })
    expect((await his()).body.items[0].summary).toBeUndefined()
    const insert = () => call(mia, 'POST', `${API}/calendars/editor@acme.test/events`, berlin('2026-10-06', '12:00', '13:00'))
    expect(await refusal(insert())).toEqual([403, 'requiredAccessLevel'])
    await apps.do('google', 'share_calendar', { person: 'eddie', with: 'mia', role: 'reader' })
    expect((await his()).body.items[0].summary).toBe('Doctor')
    const secret = await apps.do('google', 'event', { person: 'eddie', summary: 'Private', start: '2026-10-06T16:00:00', end: '2026-10-06T17:00:00', private: true })
    expect((await his(`/${secret.id}`)).body.summary).toBeUndefined()
    await apps.do('google', 'share_calendar', { person: 'eddie', with: 'mia', role: 'writer' })
    expect((await insert()).body.creator.email).toBe('member@acme.test')
    await apps.do('google', 'share_calendar', { role: 'none' })
    expect(await refusal(call(mia, 'GET', `${API}/calendars/viewer@acme.test/events`))).toEqual([404, 'notFound'])
    // Over the interface only the owner shares, and never everything with somebody outside
    const share = (value: string, role: string, calendar = 'primary') => call(mia, 'POST', `${API}/calendars/${calendar}/acl`, { scope: { type: 'user', value }, role })
    expect((await share('editor@acme.test', 'reader')).body.id).toBe('user:editor@acme.test')
    expect(await refusal(share('otto@northwind.test', 'reader'))).toEqual([403, 'cannotShareOutsideDomain'])
    expect(await refusal(share('otto@northwind.test', 'reader', 'editor@acme.test'))).toEqual([403, 'forbidden'])
  })
})

describe('what is new', () => {
  it('comes with a token, deleted events too, until the token is too old', async () => {
    const one = (await post({ summary: 'One', ...berlin('2026-10-06', '10:00', '11:00') })).body.id
    await post({ summary: 'Two', ...berlin('2026-10-06', '12:00', '13:00') })
    const page = (await get('?maxResults=1')).body
    expect(page.nextSyncToken).toBeUndefined()
    const token = (await get(`?maxResults=1&pageToken=${page.nextPageToken}`)).body.nextSyncToken
    const news = (t: string, more = '') => get(`?syncToken=${t}${more}`)
    expect((await news(token)).body.items).toEqual([])
    await remove(one)
    const { id } = await apps.do('google', 'event', { person: 'eddie', summary: 'Three', start: '2026-10-08T10:00:00', end: '2026-10-08T11:00:00', guests: ['mia'] })
    const changed = (await news(token)).body
    expect(changed.items.map((e: any) => [e.id, e.status])).toEqual([[one, 'cancelled'], [id, 'confirmed']])
    expect((await news(changed.nextSyncToken)).body.items).toEqual([])
    expect(await refusal(news(token, '&q=x'))).toEqual([400, 'invalidParameterCombination'])
    // Another question than the one that the token belongs to
    expect(await refusal(news(token, '&singleEvents=true'))).toEqual([410, 'fullSyncRequired'])
    await apps.do('google', 'forget_calendar_sync')
    expect(await refusal(news(changed.nextSyncToken))).toEqual([410, 'fullSyncRequired'])
    expect((await get()).body.nextSyncToken).toBeString()
    expect((await get('?orderBy=updated')).body.nextSyncToken).toBeUndefined()
  })

  it('is announced on a channel, without saying what it is, until the channel ends', async () => {
    const watch = (body: Record<string, unknown> = {}) => call(mia, 'POST', `${EVENTS}/watch`, { id: 'channel-1', type: 'web_hook', address: `${app.url}/calendar`, token: 'made-up', params: { ttl: '3600' }, ...body })
    const made = (await watch()).body
    expect(made).toMatchObject({ kind: 'api#channel', id: 'channel-1', token: 'made-up' })
    await apps.settle()
    expect(app.seen[0]!.text).toBe('')
    const head = (i: number) => ['state', 'id'].map(name => app.seen[i]!.headers.get(`x-goog-resource-${name}`)).concat(app.seen[i]!.headers.get('x-goog-channel-token'), app.seen[i]!.headers.get('x-goog-message-number'))
    expect(head(0)).toEqual(['sync', made.resourceId, 'made-up', '1'])
    await apps.do('google', 'event', { person: 'eddie', start: '2026-10-08T10:00:00', end: '2026-10-08T11:00:00', guests: ['mia'] })
    await apps.settle()
    expect(head(1).slice(0, 3)).toEqual(['exists', made.resourceId, 'made-up'])
    expect(Number(head(1)[3])).toBeGreaterThan(1)
    expect(await refusal(watch())).toEqual([400, 'channelIdNotUnique'])
    expect(await refusal(watch({ id: 'x', address: 'https://example.test/x' }))).toEqual([400, 'push.webhookUrlNotHttps'])
    expect(await refusal(watch({ id: 'x', type: 'mail' }))).toEqual([400, 'invalidArgument'])
    const stop = (access: string, id = 'channel-1') => call(access, 'POST', `${API}/channels/stop`, { id, resourceId: made.resourceId })
    expect(await refusal(stop(await asPerson('eddie', 'calendar')))).toEqual([403, 'forbidden'])
    expect(await refusal(stop(mia, 'other'))).toEqual([404, 'notFound'])
    // An app that is away hears it again; one that says no does not
    let status = 503
    app.answers = () => new Response(null, { status })
    app.seen.length = 0
    await post(berlin('2026-10-09', '10:00', '11:00'))
    await apps.settle()
    status = 404
    await apps.settle()
    await apps.settle()
    expect(app.seen).toHaveLength(2)
    apps.fault({ fault: 'wrong_signature', service: 'google' })
    await post(berlin('2026-10-09', '10:00', '11:00'))
    await apps.settle()
    expect(app.seen.at(-1)!.headers.get('x-goog-channel-token')).toBe('somebody-else')
    expect((await stop(mia)).status).toBe(204)
    await watch({ id: 'channel-2' })
    await apps.settle()
    app.seen.length = 0
    ahead = 3_700_000
    await apps.do('google', 'event', { person: 'mia', start: '2026-10-08T10:00:00', end: '2026-10-08T11:00:00' })
    await apps.settle()
    expect(app.seen).toHaveLength(0)
  })
})

describe('rights and limits', () => {
  it('hold for each method', async () => {
    const day = berlin('2026-10-06', '10:00', '11:00')
    const [free, readonly] = [await asPerson('mia', 'calendar.freebusy'), await asPerson('mia', 'calendar.readonly')]
    expect(await refusal(get('', free))).toEqual([403, 'insufficientPermissions'])
    expect((await call(free, 'POST', `${API}/freeBusy`, { timeMin: '2026-10-06T00:00:00Z', timeMax: '2026-10-07T00:00:00Z', items: [{ id: 'primary' }] })).status).toBe(200)
    expect(await refusal(post(day, '', readonly))).toEqual([403, 'insufficientPermissions'])
    expect((await get('', readonly)).status).toBe(200)
    const lists = (await call(mia, 'GET', `${API}/users/me/calendarList`)).body.items
    expect(lists).toMatchObject([{ id: 'member@acme.test', primary: true, accessRole: 'owner', timeZone: 'Europe/Berlin' }])
    const own = (await call(mia, 'POST', `${API}/calendars`, { summary: 'Deadlines' })).body
    expect((await call(mia, 'POST', `${API}/calendars/${own.id}/events`, day)).body.organizer).toMatchObject({ email: own.id, displayName: 'Deadlines', self: true })
    const { id } = (await post(day)).body
    expect((await call(mia, 'POST', `${EVENTS}/${id}/move?destination=${own.id}`)).body.organizer.email).toBe(own.id)
    expect((await get()).body.items).toEqual([])
    expect((await call(mia, 'GET', `${API}/users/me/settings/timezone`)).body.value).toBe('Europe/Berlin')
    expect((await call(mia, 'GET', `${API}/users/me/settings/colour`)).status).toBe(404)
  })

  it('allow 600 calls a minute for one person', async () => {
    const answers = await Promise.all(Array.from({ length: 640 }, () => call(mia, 'GET', `${API}/users/me/settings/timezone`)))
    const no = answers.filter(a => a.status !== 200)
    expect(no.length).toBeWithin(1, 41)
    expect([no[0]!.status, no[0]!.body.error.errors[0]]).toEqual([403, { domain: 'usageLimits', reason: 'userRateLimitExceeded', message: expect.any(String) }])
  })
})

describe('what is wrong in a call', () => {
  const at = berlin('2026-10-06', '10:00', '11:00')
  const event = (what: string, body: Record<string, unknown>, says: string, query = ''): Wrong => [what, () => post({ ...at, ...body }, query), 400, says]
  const list = (what: string, query: string, says: string): Wrong => [what, () => get(query), 400, says]
  const busy = (what: string, body: Record<string, unknown>, says: string): Wrong => [what, () => call(mia, 'POST', `${API}/freeBusy`, { timeMin: '2026-10-05T00:00:00Z', timeMax: '2026-10-06T00:00:00Z', items: [{ id: 'primary' }], ...body }), 400, says]
  const rule = (...recurrence: unknown[]) => ({ recurrence })

  it('is named for an event', async () => {
    const guests = (n: number) => Array.from({ length: n }, (_, i) => ({ email: `guest${i}@acme.test` }))
    expect(await notRefused([
      event('a day and a time', { start: { date: '2026-10-06', dateTime: '2026-10-06T10:00:00Z' } }, 'cannot both be given'),
      event('a day that is none', { start: { date: '6.10.2026' } }, 'Invalid format'),
      event('a day that is not there', { start: { date: '2026-13-40' } }, 'Invalid format'),
      event('a rule that is a text', { recurrence: 'RRULE:FREQ=DAILY' }, 'Invalid recurrence rule'),
      event('a line that is no rule', rule('DAILY'), 'Invalid recurrence rule'),
      event('exceptions without a rule', rule('EXDATE;TZID=Europe/Berlin:20261007T100000'), 'Invalid recurrence rule'),
      event('an exception that is no date', rule('RRULE:FREQ=DAILY', 'EXDATE:tomorrow'), 'no date of RFC 5545'),
      event('guests that are no list', { attendees: 'gus@acme.test' }, 'attendees is a list'),
      event('an answer that nobody gives', { attendees: [{ email: 'admin@acme.test', responseStatus: 'maybe' }] }, 'responseStatus maybe'),
      event('a mark with a long name', { extendedProperties: { private: { ['x'.repeat(45)]: '1' } } }, 'Invalid extended properties'),
      event('a mark that is a number', { extendedProperties: { shared: { run: 1 } } }, 'Invalid extended properties'),
      event('a title that is a number', { summary: 7 }, 'summary'),
      event('a long description', { description: 'x'.repeat(8193) }, '8192'),
      event('a visibility that is not there', { visibility: 'secret' }, 'visibility'),
      event('a state that is not there', { status: 'planned' }, 'status'),
      event('a meeting without its number', { conferenceData: { createRequest: {} } }, 'requestId', '?conferenceDataVersion=1'),
      event('26 files', { attachments: Array.from({ length: 26 }, () => ({ fileUrl: 'https://acme.test/x' })) }, '25 attachments', '?supportsAttachments=true'),
      event('a transparency that is not there', { transparency: 'glass' }, 'transparency'),
      event('a kind that is not there', { eventType: 'party' }, 'eventType'),
    ])).toEqual([])
    expect(await refusal(post({ ...at, attendees: guests(201) }))).toEqual([403, 'calendarUsageLimitsExceeded'])
    expect((await post({ ...at, attendees: guests(200) }, '?sendUpdates=none')).status).toBe(200)
  })

  it('is named for a list, a series and free times', async () => {
    const single = (await post(at)).body.id
    const token = (await get()).body.nextSyncToken
    expect(await notRefused([
      list('an order that is not there', '?orderBy=summary', 'orderBy'),
      list('a zone that is not there', '?timeZone=Mars/Base', 'timeZone'),
      list('an end before the start', '?timeMin=2026-10-06T00:00:00Z&timeMax=2026-10-05T00:00:00Z', 'time range is empty'),
      list('a token without the deleted ones', `?syncToken=${encodeURIComponent(token)}&showDeleted=false`, 'showDeleted'),
      list('the zone of one event', `/${single}?timeZone=Mars/Base`, 'timeZone'),
      list('the dates of an event that is no series', `/${single}/instances`, 'not a series'),
      busy('free times without a start', { timeMin: undefined }, 'Missing timeMin'),
      busy('free times without an end', { timeMax: undefined }, 'Missing timeMax'),
      busy('free times in no zone', { timeZone: 'Mars/Base' }, 'timeZone'),
      busy('free times of a text', { items: 'primary' }, 'items is a list'),
      busy('free times of nobody', { items: [{}] }, 'items is a list'),
    ])).toEqual([])
  })

  it('is named when an event moves, and when it is gone', async () => {
    const { id } = (await post({ ...at, attendees: [{ email: 'admin@acme.test' }] })).body
    const adam = await asPerson('adam', 'calendar')
    const team = (await call(adam, 'POST', `${API}/calendars`, { summary: 'Team' })).body.id
    expect(await notRefused([
      ['no place to go', () => call(mia, 'POST', `${EVENTS}/${id}/move`), 400, 'Missing destination'],
      ['the event of somebody else', () => call(adam, 'POST', `${EVENTS}/${id}/move?destination=${encodeURIComponent(team)}`), 403, 'forbiddenForNonOrganizer'],
    ])).toEqual([])
    expect((await remove(id)).status).toBe(204)
    expect(await refusal(patch(id, { summary: 'again' }))).toEqual([403, 'forbidden'])
    expect((await patch(id, { status: 'confirmed' })).body.status).toBe('confirmed')
  })

  it('is named for a calendar, for who may see it, and for a channel', async () => {
    const calendar = (body: unknown) => () => call(mia, 'POST', `${API}/calendars`, body)
    const share = (body: unknown) => () => call(mia, 'POST', `${API}/calendars/primary/acl`, body)
    const watch = (more: Record<string, unknown>) => () => call(mia, 'POST', `${EVENTS}/watch`, { id: 'c-1', type: 'web_hook', address: `${app.url}/back`, ...more })
    const user = { type: 'user', value: 'admin@acme.test' }
    expect(await notRefused([
      ['a calendar without a name', calendar({}), 400, 'Missing title'],
      ['a calendar in no zone', calendar({ summary: 'Team', timeZone: 'Mars/Base' }), 400, 'timeZone'],
      ['a role that is not there', share({ scope: user, role: 'king' }), 400, 'Invalid scope or role'],
      ['nobody', share({ role: 'reader' }), 400, 'Invalid scope or role'],
      ['a kind of person that is not there', share({ scope: { type: 'friend', value: 'admin@acme.test' }, role: 'reader' }), 400, 'Invalid scope value'],
      ['a person without an address', share({ scope: { type: 'user', value: 'adam' }, role: 'reader' }), 400, 'Invalid scope value'],
      ['a channel without a number', watch({ id: undefined }), 400, 'Channel id'],
      ['a channel whose number has a blank', watch({ id: 'a b' }), 400, 'Channel id'],
      ['a long token', watch({ token: 'x'.repeat(257) }), 400, '256 characters'],
      ['an end in the past', watch({ expiration: START - 1000 }), 400, 'a time to come'],
      ['an end that is no time', watch({ expiration: 'soon' }), 400, 'a time to come'],
    ])).toEqual([])
  })
})
