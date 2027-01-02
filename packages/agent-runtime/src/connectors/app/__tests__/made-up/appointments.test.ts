/**
 * Whether the time of an appointment is free (#2215, docs/agents/appointments.md), as the calendars of the made-up Google Workspace and Microsoft 365 say it. What a run
 * does with it stands in `appointments.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { AppointmentTimes, JsonObject, SentBefore, ToolCall } from '../../../../contracts/index.ts'
import type { AppConnector } from '../../index.ts'
import { ADAM, EDDIE, googleWorld, MIA } from './google-world.ts'
import { DESK, INVOICES, microsoftWorld, OTTO } from './microsoft-world.ts'

const BERLIN = 'room-berlin@fabrikam.test'
const TEN = { from: '2027-03-24T10:00:00+01:00', until: '2027-03-24T11:00:00+01:00' }
const inUtc = ([from, until]: readonly [string, string]) => ({ from: `2027-03-${from}:00Z`, until: `2027-03-${until}:00Z` })

async function look(connector: AppConnector, { call }: { call: ToolCall }, ours: readonly SentBefore[] = []): Promise<{ times: AppointmentTimes; asked: number }> {
  expect(connector.appointment!.isFor(call.operation)).toBe(true)
  let asked = 0
  const outcome = await connector.appointment!.look(call, { ours: async () => (asked++, ours) })
  if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
  return { times: outcome.output as unknown as AppointmentTimes, asked }
}

describe('the calendar of Google', () => {
  const w = googleWorld()
  const busy = (person: string, start: string, end: string, more: JsonObject = {}) => w.tell('event', { person, summary: 'Customer', start: `2027-03-${start}:00`, end: `2027-03-${end}:00`, zone: 'Europe/Berlin', ...more })
  const event = (input: JsonObject, action = 'make-event') => w.callOf(action, { title: 'Consultation', ...(action === 'make-event' && TEN), ...input })
  const seen = async (input: JsonObject, action?: string, ours?: readonly SentBefore[]) => (await look(w.connector, event(input, action), ours)).times

  test('says what stands there, without a word of what it is, and leaves out what takes no time', async () => {
    await busy('mia', '24T10:30', '24T12:00')
    await busy('mia', '24T08:00', '24T09:00', { free: true })
    await busy('mia', '23T10:00', '23T11:00')
    const times = await seen({ guests: [EDDIE, OTTO], person: MIA })
    expect(times).toMatchObject({ dates: [{ from: '2027-03-24T09:00:00Z', until: '2027-03-24T10:00:00Z' }], zone: 'Europe/Berlin', invites: true, looked: { from: '2027-03-23T23:00:00Z', until: '2027-03-31T22:00:00Z' } })
    // of somebody outside nobody knows when they are busy, and that is no reason
    expect(times.calendars).toEqual([{ of: MIA, kind: 'calendar', busy: [inUtc(['24T09:30', '24T11:00'])] }, { of: EDDIE, kind: 'guest', busy: [] }])
    expect(times.takes).toEqual([{ of: MIA, isGuest: false }, { of: EDDIE, isGuest: true }, { of: OTTO, isGuest: true }])
    expect(JSON.stringify(times)).not.toContain('Customer')
    // it only looks
    expect(w.asked.filter((one) => !one.startsWith('GET') && !one.includes('freeBusy') && !one.includes('token'))).toEqual([])
  })
  test('of a guest and of somebody who is the calendar itself: each once', async () => {
    await busy('eddie', '24T10:00', '24T10:30')
    const { calendars } = await seen({ guests: [EDDIE, MIA], person: MIA })
    expect(calendars).toEqual([{ of: MIA, kind: 'calendar', busy: [] }, { of: EDDIE, kind: 'guest', busy: [inUtc(['24T09:00', '24T09:30'])] }])
  })
  test('without the right to ask when others are busy, the calendar itself still counts', async () => {
    await w.signIn('mia', 'calendar.events')
    await busy('mia', '24T10:00', '24T11:00')
    await busy('eddie', '24T10:00', '24T11:00')
    expect((await seen({ guests: [EDDIE] })).calendars).toEqual([{ of: null, kind: 'calendar', busy: [inUtc(['24T09:00', '24T10:00'])] }])
  })
  test('with more than twenty guests only the calendar counts: somebody is always busy', async () => {
    await busy('eddie', '24T10:00', '24T11:00')
    const many = [EDDIE, ...Array.from({ length: 20 }, (_, n) => `guest-${n}@northwind.test`)]
    const times = await seen({ guests: many, person: MIA })
    expect(times.calendars.map(({ of }) => of)).toEqual([MIA])
    expect(times.takes).toEqual([{ of: MIA, isGuest: false }])
  })
  test('a note for a whole day takes no time, and an end before the beginning is for the action to say', async () => {
    await busy('mia', '24T10:00', '24T11:00')
    for (const more of [{ isAllDay: true }, { until: TEN.from }] as JsonObject[]) expect(await seen(more)).toBeNull()
  })
  test('of a series it looks at the dates of eight weeks, by the clock of the wall', async () => {
    const { dates, looked } = await seen({ every: 'week', zone: 'Europe/Berlin' })
    expect([dates.length, dates[0]!.from, dates[1]!.from]).toEqual([8, '2027-03-24T09:00:00Z', '2027-03-31T08:00:00Z'])
    expect(looked.until).toBe(dates.at(-1)!.until)
    expect((await seen({ every: 'work-day', zone: 'Europe/Berlin', lastDay: '2027-03-30' })).dates.map(({ from }) => from.slice(0, 10))).toEqual(['2027-03-24', '2027-03-25', '2027-03-26', '2027-03-29', '2027-03-30'])
    expect((await seen({ every: 'month', zone: 'Europe/Berlin' })).dates.map(({ from }) => from.slice(0, 10))).toEqual(['2027-03-24', '2027-04-24'])
    expect([(await seen({ every: 'day' })).dates.length, (await seen({ every: 'two-weeks' })).dates.length, (await seen({ every: 'year' })).dates.length]).toEqual([56, 4, 1])
  })
  test('the appointment itself is not in the way: when it was made by the try before, and when it is moved', async () => {
    const made = event({ guests: [EDDIE], person: MIA })
    const { output } = (await w.connector.write(made.call)) as unknown as { output: { event: string } }
    expect((await look(w.connector, made)).times.calendars[0]!.busy).toEqual([])
    // half an hour later: its guest was busy only because of it
    await busy('eddie', '24T11:30', '24T12:00')
    const moved = await seen({ event: output.event, from: '2027-03-24T10:30:00+01:00', until: '2027-03-24T11:45:00+01:00', person: MIA }, 'change-event')
    expect(moved.dates).toEqual([inUtc(['24T09:30', '24T10:45'])])
    expect(moved.calendars).toEqual([{ of: MIA, kind: 'calendar', busy: [] }, { of: EDDIE, kind: 'guest', busy: [inUtc(['24T10:30', '24T11:00'])] }])
    // without a word about its end it stays as long as it was
    expect((await seen({ event: output.event, from: '2027-03-25T08:00:00+01:00', person: MIA }, 'change-event')).dates).toEqual([inUtc(['25T07:00', '25T08:00'])])
  })
  test('of a change only what is new: nothing for a title, and who comes to it for more guests', async () => {
    const { event: id } = await w.out('make-event', { title: 'Consultation', ...TEN, guests: [EDDIE], person: MIA })
    await busy('adam', '24T10:00', '24T10:15')
    for (const more of [{ title: 'Other' }, { ...TEN }, { removeGuests: [EDDIE] }] as JsonObject[]) expect(await seen({ event: id, person: MIA, ...more }, 'change-event')).toBeNull()
    expect((await seen({ event: id, person: MIA, addGuests: [ADAM] }, 'change-event')).calendars).toEqual([{ of: ADAM, kind: 'guest', busy: [inUtc(['24T09:00', '24T09:15'])] }])
  })
  test('of a series that gets other hours, its next dates', async () => {
    const { event: id } = await w.out('make-event', { title: 'Weekly', from: '2027-03-22T09:00:00+01:00', until: '2027-03-22T10:00:00+01:00', zone: 'Europe/Berlin', every: 'week', lastDay: '2027-04-05', person: MIA })
    await busy('mia', '29T11:00', '29T12:00')
    const { dates, calendars } = await seen({ event: id, from: '2027-03-22T11:30:00+01:00', person: MIA }, 'change-event')
    // the first one is over by now
    expect(dates.map(({ from }) => from)).toEqual(['2027-03-29T09:30:00Z', '2027-04-05T09:30:00Z'])
    expect(calendars).toEqual([{ of: MIA, kind: 'calendar', busy: [inUtc(['29T09:00', '29T10:00'])] }])
  })
  test('a calendar in which several may stand at the same time is not in the way, and nobody waits for it', async () => {
    await busy('mia', '24T10:00', '24T11:00')
    for (const said of ['own', `team@acme.test, ${MIA.toUpperCase()}`]) {
      w.settings.fields = { many_at_once: said }
      expect(await seen({ person: MIA })).toMatchObject({ calendars: [], takes: [] })
      expect((await seen({ person: EDDIE, guests: [MIA] })).calendars.find(({ of }) => of === MIA)?.busy).toHaveLength(1)
    }
    w.settings.fields = { many_at_once: 'team@acme.test' }
    expect((await seen({ person: MIA })).calendars[0]!.busy).toHaveLength(1)
    delete w.settings.fields
  })
  test('a guest whom this work has invited for the same hour in another calendar is not busy because of that', async () => {
    const wrote: JsonObject = { title: 'In the calendar of the team', ...TEN, guests: [EDDIE], person: ADAM }
    await w.out('make-event', wrote)
    const input = { guests: [EDDIE], person: MIA }
    expect((await seen(input)).calendars[1]).toEqual({ of: EDDIE, kind: 'guest', busy: [inUtc(['24T09:00', '24T10:00'])] })
    const sent: SentBefore = { attemptId: '1', key: null, at: '2027-03-01T00:00:00Z', operation: event({}).call.operation, input: wrote, output: {} }
    expect((await seen(input, 'make-event', [{ ...sent, input: wrote }])).calendars[1]!.busy).toEqual([])
    // the package that wrote it has names of its own for begin and end
    const named = { ...sent, operation: { ...sent.operation, values: { title: '${input.what}', from: '${input.begins}', until: '${input.ends}' } }, input: { what: 'Visit', begins: TEN.from, ends: TEN.until } }
    expect((await seen(input, 'make-event', [named])).calendars[1]!.busy).toEqual([])
    // and nobody is asked for it while nobody is busy
    expect((await look(w.connector, event({ guests: [ADAM], person: EDDIE, from: '2027-03-25T10:00:00+01:00', until: '2027-03-25T11:00:00+01:00' }))).asked).toBe(0)
  })
  test('another calendar by its address, and one that nobody may see', async () => {
    await busy('mia', '24T10:00', '24T11:00')
    expect((await seen({ calendar: MIA, person: MIA })).calendars).toEqual([{ of: MIA, kind: 'calendar', busy: [inUtc(['24T09:00', '24T10:00'])] }])
    const { call } = event({ calendar: 'nobody@northwind.test', person: MIA })
    expect(await w.connector.appointment!.look(call, { ours: async () => [] })).toMatchObject({ kind: 'refused' })
  })
  test('is for what makes or moves an appointment, and for nothing else', () => {
    for (const action of ['cancel-event', 'send-mail', 'read-event']) expect(w.connector.appointment!.isFor({ app: 'google-workspace', action, version: '1' })).toBe(false)
  })
})

describe('the calendar of Microsoft', () => {
  const w = microsoftWorld()
  const busy = (person: string, start: string, end: string, more: JsonObject = {}) => w.tell('meeting', { person, subject: 'Customer', start: `2027-03-${start}:00`, end: `2027-03-${end}:00`, ...more })
  const event = (input: JsonObject, action = 'make-event') => w.callOf(action, { title: 'Consultation', ...(action === 'make-event' && { ...TEN, zone: 'Europe/Berlin' }), ...input })
  const seen = async (input: JsonObject, action?: string) => (await look(w.connector, event(input, action))).times

  test('says what stands there, and that of a room', async () => {
    await busy('mia', '24T10:30', '24T12:00', { show_as: 'tentative' })
    await busy('mia', '24T10:00', '24T11:00', { show_as: 'free' })
    await busy('mia', '24T10:00', '24T11:00', { show_as: 'workingElsewhere' })
    await busy('adam', '24T09:30', '24T10:15', { attendees: [BERLIN] })
    const times = await seen({ guests: [EDDIE, OTTO], rooms: [BERLIN] })
    expect(times).toMatchObject({ dates: [inUtc(['24T09:00', '24T10:00'])], zone: 'Europe/Berlin', invites: true })
    expect(times.calendars).toEqual([{ of: null, kind: 'calendar', busy: [inUtc(['24T09:30', '24T11:00'])] }, { of: EDDIE, kind: 'guest', busy: [] }, { of: BERLIN, kind: 'room', busy: [inUtc(['24T08:30', '24T09:15'])] }])
    expect(JSON.stringify(times)).not.toContain('Customer')
  })
  test('of a shared mailbox, and a program that looks in its name', async () => {
    await busy(INVOICES, '24T10:00', '24T11:00')
    expect((await seen({ mailbox: INVOICES })).calendars).toEqual([{ of: INVOICES, kind: 'calendar', busy: [inUtc(['24T09:00', '24T10:00'])] }])
    await w.asProgram([DESK], 'Calendars.ReadWrite')
    await busy('eddie', '24T10:00', '24T11:00')
    expect((await seen({ mailbox: DESK, guests: [EDDIE] })).calendars).toEqual([{ of: DESK, kind: 'calendar', busy: [] }, { of: EDDIE, kind: 'guest', busy: [inUtc(['24T09:00', '24T10:00'])] }])
  })
  test('what Microsoft says no to is no reason: an account of a person for themselves has no colleagues', async () => {
    await busy('mia', '24T10:00', '24T11:00')
    w.onTheWay(async ([, address], send) => (String(address).includes('getSchedule') ? Response.json({ error: { code: 'ErrorInvalidRequest', message: 'Not for this kind of account.' } }, { status: 400 }) : send()))
    expect((await seen({ guests: [EDDIE] })).calendars).toEqual([{ of: null, kind: 'calendar', busy: [inUtc(['24T09:00', '24T10:00'])] }])
  })
  test('the appointment itself is not in the way: when it was made by the try before, and when it is moved', async () => {
    const made = event({ guests: [EDDIE], rooms: [BERLIN] })
    const { output } = (await w.connector.write(made.call)) as unknown as { output: { event: string } }
    expect((await look(w.connector, made)).times.calendars[0]!.busy).toEqual([])
    const moved = await seen({ event: output.event, from: '2027-03-24T10:30:00+01:00' }, 'change-event')
    expect(moved.dates).toEqual([inUtc(['24T09:30', '24T10:30'])])
    expect(moved.calendars).toEqual([{ of: null, kind: 'calendar', busy: [] }, { of: EDDIE, kind: 'guest', busy: [] }, { of: BERLIN, kind: 'room', busy: [] }])
    // another room for the same hour: only that one
    await busy('adam', '24T10:00', '24T12:00', { attendees: ['room-new-york@fabrikam.test'] })
    expect((await seen({ event: output.event, rooms: ['room-new-york@fabrikam.test'] }, 'change-event')).calendars).toEqual([{ of: 'room-new-york@fabrikam.test', kind: 'room', busy: [inUtc(['24T09:00', '24T11:00'])] }])
    for (const more of [{ title: 'Other' }, { rooms: [BERLIN] }, { rooms: [] }] as JsonObject[]) expect(await seen({ event: output.event, ...more }, 'change-event')).toBeNull()
  })
  test('of a series its dates, and the next ones when its hours change', async () => {
    const weekly = { title: 'Weekly', from: '2027-03-22T09:00:00+01:00', until: '2027-03-22T10:00:00+01:00', every: 'week', lastDay: '2027-04-05' }
    expect((await seen(weekly)).dates.map(({ from }) => from)).toEqual(['2027-03-22T08:00:00Z', '2027-03-29T07:00:00Z', '2027-04-05T07:00:00Z'])
    const { event: id } = await w.out('make-event', { ...weekly, zone: 'Europe/Berlin' })
    await busy('mia', '29T11:00', '29T12:00')
    const { dates, calendars } = await seen({ event: id, from: '2027-03-22T11:30:00+01:00' }, 'change-event')
    // the first one is over by now
    expect(dates.map(({ from }) => from)).toEqual(['2027-03-29T09:30:00Z', '2027-04-05T09:30:00Z'])
    expect(calendars).toEqual([{ of: null, kind: 'calendar', busy: [inUtc(['29T09:00', '29T10:00'])] }])
  })
  test('a calendar in which several may stand at the same time, a whole day, and one that somebody else has made', async () => {
    await busy('mia', '24T10:00', '24T11:00')
    const { fields } = w.settings
    w.settings.fields = { ...(fields as JsonObject), many_at_once: 'own' }
    expect(await seen({})).toMatchObject({ calendars: [], takes: [] })
    w.settings.fields = fields!
    expect(await seen({ isAllDay: true })).toBeNull()
    await busy('adam', '25T10:00', '25T11:00', { attendees: ['mia'] })
    const [theirs] = (await w.out('find-events', { from: '2027-03-25T00:00:00Z', until: '2027-03-26T00:00:00Z' })) as Array<{ event: string }>
    expect(await seen({ event: theirs!.event, from: '2027-03-25T15:00:00+01:00' }, 'change-event')).toBeNull()
  })
})
