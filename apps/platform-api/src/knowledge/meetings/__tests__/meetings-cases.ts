/**
 * Meetings that arrive by themselves (KNW-6, #1945) against PostgreSQL and one of the made-up Teams, Zoom and Google Meet, over HTTP and through
 * the jobs of the queue, minute by minute. The same for each of the three (`arriving-meetings-<place>.integration.ts`):
 *
 * - 20 meetings on a calendar, of which 6 were chosen: exactly these 6 are in the project, in the folder of their series, with speakers and
 *   times, within 15 minutes after they ended, and an agent has begun to read each.
 * - What the place is asked for; a meeting without a transcript, in three parts, of four hours; a series with a new name; two people in one
 *   meeting; what is deleted there; a sign-in that ended; a place that does not answer; disconnecting.
 *
 * How a person decides, and who may, is in arriving-meetings-choices.integration.ts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_RIGHTS, type KnowledgeConnection, type MeetingConnectionKind, MeetingsDisconnected } from '@nexgile/platform-client'
import { A, P, w } from '../../__tests__/sync-world.ts'
import { lookFor } from '../look.ts'
import {
  call, came, CARLA, choose, chooseSeries, closeMeetingsWorld, connect, DAY, expectNoWord, fakes, held, HOUR, inbox, later, look, mia, mine, MINUTE, namesCame, nothingThere, ok, openMeetingsWorld, pass, PLACES, readings, REDIRECT, SAID, server, signedIn, signInAt,
} from './meetings-world.ts'

const titled = (kind: MeetingConnectionKind) => ({ teams_meetings: 'Microsoft Teams', zoom_meetings: 'Zoom', google_meet: 'Google Meet' })[kind]

export function describeCases(kind: MeetingConnectionKind): void {
  setDefaultTimeout(120_000)
  beforeAll(() => openMeetingsWorld(`km-${PLACES[kind]}`), 120_000)
  afterAll(closeMeetingsWorld)
  beforeEach(nothingThere)
  /** What a meeting was called, who was in it and what was said is in no line of the log, and neither is a token. */
  afterEach(() => expectNoWord(['Weekly', 'refund', 'Eddie', '@', 'made-up-meetings-secret', ...Object.values(PLACES).flatMap((place) => fakes[place].signIn.issued)]))

  describe(kind, () => {
    const place = () => fakes[PLACES[kind]]
    let connection: KnowledgeConnection
    /** The Editor signed in and chose the meetings with "weekly" in their name; the first look is over. */
    async function ready(over: { isPrivate?: boolean; outsideKnow?: boolean } = {}) {
      connection = await connect(kind)
      expect(await signedIn(P.editor, connection)).toBe('ok')
      const choice = ok(await choose(P.editor, { kind: 'words', connectionId: connection.id, words: 'weekly', isPrivate: false, everyoneKnows: true, outsideKnow: false, ...over }), 201)
      await pass(1)
      return choice
    }
    const recent = async (who = P.editor) => (await mine(who)).recent.map((m) => [m.name, m.state, m.reason])

    test('20 meetings on the calendar, 6 of them chosen: exactly these come, with speakers and times, within 15 minutes', async () => {
      const connection = await connect(kind)
      expect(connection).toMatchObject({ kind, state: 'ok', credential: 'people', signIn: { mine: 'needed', people: 0 } })
      expect(await signedIn(P.editor, connection)).toBe('ok')
      held(place(), 'Weekly', { series: 'weekly', endedMinutesAgo: 7 * 24 * 60 })
      const choice = await chooseSeries(P.editor, connection.id, 'Weekly')
      expect(choice).toMatchObject({ kind: 'series', name: 'Weekly', isPrivate: false, everyoneKnowsAt: expect.any(String), outsideKnowAt: null, meetings: 0 })
      ok(await choose(P.editor, { kind: 'words', connectionId: connection.id, words: 'shop', isPrivate: false, everyoneKnows: true, outsideKnow: false }), 201)

      await pass(1)

      // twenty in a day, one after the other: three of the series, three with the word in their name
      const names = ['Weekly', 'Lunch', 'Shop: refunds', 'Salaries', 'One to one', 'Weekly', 'Interview', 'The SHOP in spring', 'Doctor', 'Budget', 'Weekly', 'Works council', 'Workshop on returns', 'Training', 'Coffee', 'Team day', 'Review', 'Planning', 'Appraisal', 'Farewell']
      const waits: number[] = []
      for (const [i, name] of names.entries()) {
        const meeting = held(place(), name, { minutes: 5, ...(name === 'Weekly' ? { series: 'weekly' } : i % 4 === 1 ? { series: `other-${i}` } : {}) })
        const isOurs = name === 'Weekly' || /shop/i.test(name)
        const before = readings.length
        await pass(12)
        if (!isOurs) {
          expect([name, readings.length]).toEqual([name, before])
          continue
        }
        expect([name, readings.length]).toEqual([name, before + 1])
        waits.push((readings.at(-1)!.at - meeting.endedAt.getTime()) / MINUTE)
      }
      const files = await came()
      expect(files).toHaveLength(6)
      expect(files.map((f) => f.folder)).toEqual(['Meetings', 'Meetings', 'Meetings', 'Meetings/Weekly', 'Meetings/Weekly', 'Meetings/Weekly'])
      expect(files.slice(0, 3).map((f) => f.name.replace(/, .*/, '').replace(/\.vtt$/, ''))).toEqual(['Shop refunds', 'The SHOP in spring', 'Workshop on returns'])
      expect(new Set(files.map((f) => f.status))).toEqual(new Set(['ready']))
      for (const { text } of files) {
        expect(text).toContain('Eddie Editor')
        expect(text).toContain('Up to 1,000 the team decides.')
        expect(text).toContain('00:21')
      }
      expect(new Set(readings.map((r) => r.fileId)).size).toBe(6)
      expect(Math.max(...waits)).toBeLessThan(15)
      console.log(`[knw-6] ${titled(kind)}: 6 of 20 meetings came; from their end to the agent that reads them ${Math.min(...waits)} to ${Math.max(...waits)} minutes`)

      const { choices, waiting, recent, places } = await mine(P.editor)
      expect(choices.map((c) => [c.kind, c.name, c.meetings])).toEqual([['series', 'Weekly', 3], ['words', 'shop', 3]])
      expect(waiting).toEqual([])
      expect(recent.map((m) => m.state)).toEqual(Array(6).fill('taken'))
      expect(places).toMatchObject([{ id: connection.id, signIn: 'done', choices: 2, files: 6 }])
      // what was not chosen is written nowhere
      expect(await w.t.admin`select 1 from meeting_arrivals where name not in ('Weekly') and name !~* 'shop'`).toHaveLength(0)
      expect(await inbox(P.editor)).toEqual([])
      // what is known is not asked about again: the next looks read the list of the meetings and nothing of each
      server.forget()
      expect((await pass(6, 'looks')).map((l) => [l.result, l.found, l.taken])).toContainEqual(['ok', 0, 0])
      expect(server.seen.filter((r) => /participants|transcript|\/rec\//.test(r.path)).map((r) => r.path)).toEqual([])
    })

    test('asks for the rights that are listed and no other; whoever leaves one out is told so, and is not signed in', async () => {
      connection = await connect(kind)
      const address = new URL(await signInAt(P.editor, connection.id))
      const asked = (address.searchParams.get('scope') ?? '').split(' ').filter(Boolean).map((right) => right.replace('https://graph.microsoft.com/', ''))
      // at Zoom the app says it, and its page shows it to the person
      expect(asked.sort()).toEqual(kind === 'zoom_meetings' ? [] : [...KNOWLEDGE_CONNECTION_RIGHTS[kind]].sort())
      expect(address.searchParams.get('redirect_uri')).toBe(REDIRECT)
      expect(address.searchParams.get('code_challenge_method')).toBe('S256')
      if (kind === 'google_meet') expect([address.searchParams.get('access_type'), address.searchParams.get('prompt')]).toEqual(['offline', 'consent'])
      if (kind === 'teams_meetings') expect(address.searchParams.get('prompt')).toBeNull()
      expect(await signedIn(P.editor, connection, { as: null })).toBe('denied')
      expect((await mine(P.editor)).places).toMatchObject([{ signIn: 'needed' }])
      if (kind === 'zoom_meetings') return
      for (const right of KNOWLEDGE_CONNECTION_RIGHTS[kind].filter((r) => r !== 'offline_access')) {
        expect([right, await signedIn(P.editor, connection, { withholds: [right] })]).toEqual([right, 'denied'])
        expect((await mine(P.editor)).places).toMatchObject([{ signIn: 'needed' }])
      }
      // what was given in between was given back, where the place takes it
      if (kind === 'google_meet') expect(place().signIn.signedIn()).toEqual([])
      expect(await signedIn(P.editor, connection)).toBe('ok')
      expect((await mine(P.editor)).places).toMatchObject([{ signIn: 'done' }])
    })

    test('a meeting without a transcript brings nothing and is said to have none after a day; one that comes late comes', async () => {
      await ready()
      const silent = held(place(), 'Weekly, nobody wrote it down', { lines: null })
      const late = held(place(), 'Weekly, late', { lines: null })
      await pass(12)
      // Zoom names a meeting only once there is something of it
      expect((await recent()).sort()).toEqual(kind === 'zoom_meetings' ? [] : [['Weekly, late', 'waiting', null], ['Weekly, nobody wrote it down', 'waiting', null]])
      expect(await came()).toEqual([])
      await later(3 * HOUR)
      place().write(late, SAID)
      await pass(12)
      expect(await recent()).toContainEqual(['Weekly, late', 'taken', null])
      await later(22 * HOUR)
      await pass(6)
      expect((await recent()).sort()).toEqual(kind === 'zoom_meetings' ? [['Weekly, late', 'taken', null]] : [['Weekly, late', 'taken', null], ['Weekly, nobody wrote it down', 'none', null]])
      expect(await came()).toHaveLength(1)
      // it is not asked for again
      server.forget()
      place().write(silent, SAID)
      if (kind !== 'zoom_meetings') {
        await pass(12)
        expect(await came()).toHaveLength(1)
      }
    })

    test('a transcript that is still being written is waited for; three parts are one text in their order, also when the last comes later', async () => {
      await ready()
      const meeting = held(place(), 'Weekly', { series: 'weekly', minutes: 90, lines: null })
      place().write(meeting, [{ speaker: 'Mia Member', at: 5, text: 'Second part.' }], { from: 1800 })
      place().write(meeting, [{ speaker: 'Eddie Editor', at: 2, text: 'First part.' }], { from: 0, isReady: false })
      await pass(12)
      // Teams lists a transcript once it is written: nobody can tell that another one comes
      expect(await came()).toHaveLength(kind === 'teams_meetings' ? 1 : 0)
      for (const stretch of meeting.stretches) stretch.isReady = true
      if (kind === 'teams_meetings') await later(HOUR)
      await pass(12)
      const [file] = await came()
      const first = file!.text
      expect(first.indexOf('First part.')).toBeLessThan(first.indexOf('Second part.'))
      for (const words of ['First part.', 'Second part.', 'Eddie Editor', 'Mia Member', '00:30:05']) expect(first).toContain(words)
      place().write(meeting, [{ speaker: 'Mia Member', at: 9, text: 'Third part.' }], { from: 3600 })
      await later(2 * HOUR)
      await pass(65)
      const files = await came()
      expect(files).toHaveLength(1)
      expect(files[0]!.id).toBe(file!.id)
      for (const words of ['First part.', 'Second part.', 'Third part.', '01:00:09']) expect(files[0]!.text).toContain(words)
    })

    test('people use one address for meetings that follow each other: each keeps its own words and its own people', async () => {
      await ready()
      // at 9:00, 9:20 and 9:40 under one address, and only the second was chosen
      held(place(), 'Interview', { series: 'room', minutes: 20, endedMinutesAgo: 20, lines: [{ speaker: 'Carla Customer', at: 5, text: 'I would like to work with you.' }], with: [CARLA] })
      held(place(), 'Weekly', { series: 'room', minutes: 20 })
      await pass(20)
      const [first] = await came()
      held(place(), 'Salaries', { series: 'room', minutes: 20, lines: [{ speaker: 'Carla Customer', at: 0, text: 'What Eddie earns stays between us.' }], with: [CARLA] })
      await later(HOUR)
      await pass(65)
      const files = await came()
      expect(files.map((f) => [f.id, f.name.split(',')[0]])).toEqual([[first!.id, 'Weekly']])
      expect(files[0]!.text).toBe(first!.text)
      expect(files[0]!.text).toContain('Up to 1,000 the team decides.')
      expect(files[0]!.text).not.toMatch(/Carla|work with you/)
      expect(await recent()).toEqual([['Weekly', 'taken', null]])
      // one that began only after its time is the nearest there is
      place().write(held(place(), 'Weekly, too late', { minutes: 10, lines: null }), SAID, { from: 15 * 60 })
      // what was said the day before stays there, although no other meeting is near
      held(place(), 'Before the choice', { series: 'daily', endedMinutesAgo: 24 * 60, lines: [{ speaker: 'Carla Customer', at: 5, text: 'I heard that you look for somebody.' }], with: [CARLA] })
      held(place(), 'Weekly of today', { series: 'daily' })
      await pass(12)
      const all = await came()
      expect(all).toHaveLength(3)
      for (const { text } of all) {
        expect(text).toContain('Up to 1,000 the team decides.')
        expect(text).not.toContain('Carla')
      }
    })

    test('a meeting of four hours with 2,400 lines', async () => {
      await ready()
      const lines = Array.from({ length: 2400 }, (_, i) => ({ speaker: i % 2 ? 'Mia Member' : 'Eddie Editor', at: i * 6, text: `Sentence number ${i + 1} of the long meeting.` }))
      held(place(), 'Weekly', { minutes: 240, lines })
      await pass(12)
      const [file] = await came()
      expect(file!.status).toBe('ready')
      expect(file!.text).toContain('(03:59:54): Sentence number 2400 of the long meeting.')
      for (const i of [1, 1200, 2399]) expect(file!.text).toContain(`Sentence number ${i} of`)
      expect(readings).toHaveLength(1)
    })

    test('a series with a new name is the same series: its meetings go on, in the same folder', async () => {
      connection = await connect(kind)
      await signedIn(P.editor, connection)
      held(place(), 'Weekly', { series: 'weekly', endedMinutesAgo: 60 })
      const choice = await chooseSeries(P.editor, connection.id, 'Weekly')
      await pass(1)
      held(place(), 'Weekly', { series: 'weekly' })
      await pass(12)
      held(place(), 'Shop team, every week', { series: 'weekly' })
      held(place(), 'Weekly', { series: 'another one with the old name' })
      await pass(12)
      const files = await came()
      expect(files.map((f) => f.folder)).toEqual(['Meetings/Weekly', 'Meetings/Weekly'])
      expect(files.map((f) => f.name.split(',')[0]).sort()).toEqual(['Shop team', 'Weekly'])
      expect((await mine(P.editor)).choices).toMatchObject([{ id: choice.id, name: 'Shop team, every week', meetings: 2 }])
    })

    test('the folders are of the people: they have a name and a place of their own, with other pages in them, and the next meeting follows', async () => {
      connection = await connect(kind)
      await signedIn(P.editor, connection)
      held(place(), 'Weekly', { series: 'weekly', endedMinutesAgo: 60 })
      held(place(), 'Sales', { series: 'sales', endedMinutesAgo: 60 })
      await chooseSeries(P.editor, connection.id, 'Weekly')
      await chooseSeries(P.editor, connection.id, 'Sales')
      ok(await choose(P.editor, { kind: 'words', connectionId: connection.id, words: 'kick-off', isPrivate: false, everyoneKnows: true, outsideKnow: false }), 201)
      await pass(1)
      held(place(), 'Weekly', { series: 'weekly' })
      held(place(), 'Kick-off')
      await pass(12)
      const [source] = (await w.t.admin`select project_id as "projectId" from knowledge_sources where org_id = ${A} and connection_id = ${connection.id}`) as Array<{ projectId: string }>
      const tree = (path = '') => `/knowledge-places/${source!.projectId}/tree${path}`
      const level = async (folderId: string | null, of = 'ours') => ok(await call(P.editor, 'GET', tree(`?of=${of}${folderId ? `&in=${folderId}` : ''}`)))
      const meetings = (await level(null)).items.find((i: { name: string }) => i.name === 'Meetings')
      expect(meetings).toMatchObject({ kind: 'folder', connected: false, below: 2 })
      const inside = await level(meetings.folderId)
      expect(inside).toMatchObject({ noPages: null, items: [{ name: 'Weekly', kind: 'folder', connected: false }, { name: 'Kick-off.vtt', kind: 'file', connected: true }] })
      // the file is the source's still
      const moved = await call(P.editor, 'POST', tree('/moves'), { item: { fileId: inside.items[1].fileId }, under: null })
      expect([moved.status, moved.body.error?.details?.reason]).toEqual([409, 'connected'])

      const weekly = inside.items[0].folderId as string
      ok(await call(P.editor, 'PATCH', `/knowledge-folders/${meetings.folderId}`, { name: 'Talks' }))
      ok(await call(P.editor, 'PATCH', `/knowledge-folders/${weekly}`, { name: 'Shop' }))
      ok(await call(P.editor, 'POST', tree('/moves'), { item: { folderId: weekly }, under: null }))
      ok(await call(P.editor, 'POST', tree('/pages'), { name: 'What we agreed', under: { folderId: weekly } }), 201)
      held(place(), 'Weekly', { series: 'weekly' })
      held(place(), 'Kick-off again')
      held(place(), 'Sales', { series: 'sales' })
      await pass(12)
      const folders = async () => (await came()).map((f) => `${f.folder}: ${f.name.split(/[,.]/)[0]}`).sort()
      // the first of a series begins where they all begin
      const all = ['Meetings/Sales: Sales', 'Shop: Weekly', 'Shop: Weekly', 'Talks: Kick-off', 'Talks: Kick-off again']
      expect(await folders()).toEqual(all)
      // whoever looks at all of them again puts none of them back
      await later(HOUR)
      await pass(65)
      expect(await folders()).toEqual(all)
    })

    test('two people of the project were in the same meeting: one file, and both have it', async () => {
      const arrivals = async () => (await w.t.admin`select 1 from audit_events where org_id = ${A} and action = 'specs.knowledge.meeting_arrived'`).length
      const before = await arrivals()
      await ready()
      expect(await signedIn(mia, connection)).toBe('ok')
      ok(await choose(mia, { kind: 'words', connectionId: connection.id, words: 'weekly', isPrivate: false, everyoneKnows: true, outsideKnow: false }), 201)
      await pass(1)
      held(place(), 'Weekly')
      await pass(12)
      expect(await came()).toHaveLength(1)
      // each has it read as themselves, and the second finds it begun (the test of `readArrived`)
      expect(new Set(readings.map((r) => r.fileId)).size).toBe(1)
      expect(await recent()).toEqual([['Weekly', 'taken', null]])
      // Zoom gives a recording to whoever held the meeting, and to nobody else
      expect(await recent(mia)).toEqual(kind === 'zoom_meetings' ? [] : [['Weekly', 'taken', null]])
      if (kind === 'zoom_meetings') return
      const file = (await mine(P.editor)).recent[0]!.fileId
      expect((await mine(mia)).recent[0]!.fileId).toBe(file)
      expect(await arrivals()).toBe(before + 1)
      // the first person signs out and deletes theirs: the file is the other's too, and stays
      expect(MeetingsDisconnected.parse(ok(await call(P.editor, 'DELETE', `/meeting-accounts/${connection.id}?files=delete`)))).toEqual({ deleted: 0, kept: 1 })
      await later(2 * HOUR)
      await pass(65)
      expect(await came()).toHaveLength(1)
    })

    test('what is deleted there goes here too: the transcript of one, and all of another', async () => {
      await ready()
      await pass(3)
      const [one, two] = [held(place(), 'Weekly one'), held(place(), 'Weekly two', { endedMinutesAgo: 1 })]
      held(place(), 'Weekly three', { endedMinutesAgo: 2 })
      await pass(12)
      expect(await came()).toHaveLength(3)
      place().forget(one)
      two.isGone = true
      await later(HOUR)
      await pass(65)
      expect((await namesCame())).toEqual(['Meetings/Weekly three'])
      const states = (await w.t.admin`select name, source_state from knowledge_files where org_id = ${A} and source_id is not null and name not like 'deleted:%' order by name`) as Array<{ name: string; source_state: string }>
      expect(states.filter((s) => s.source_state === 'gone')).toHaveLength(0)
    })

    test('the sign-in ended there: one message, and after a new one everything of the last 14 days', async () => {
      await ready()
      place().signIn.signOut(P.editor.email.toLowerCase())
      held(place(), 'Weekly one')
      await pass(20)
      expect(await inbox(P.editor)).toEqual([{ type: 'specs.meeting.sign_in', payload: expect.objectContaining({ system: kind }) }])
      expect((await mine(P.editor)).places).toMatchObject([{ signIn: 'ended', choices: 1 }])
      // a look that was still in the queue says nothing more
      for (let i = 0; i < 2; i++) {
        w.clock.now += MINUTE
        expect((await lookFor(look, { orgId: A, connectionId: connection.id, userId: P.editor.userId }, new AbortController().signal)).result).toBe('signed_out')
      }
      expect(await inbox(P.editor)).toHaveLength(1)
      await later(20 * DAY)
      held(place(), 'Weekly two', { endedMinutesAgo: 13 * 24 * 60 })
      held(place(), 'Weekly three', { endedMinutesAgo: 60 })
      await pass(10)
      expect(await came()).toEqual([])
      expect(await inbox(P.editor)).toHaveLength(1)
      expect(await signedIn(P.editor, connection)).toBe('ok')
      await pass(12)
      expect((await namesCame())).toEqual(['Meetings/Weekly three', 'Meetings/Weekly two'])
      // it ends once more: that is told again
      place().signIn.signOut(P.editor.email.toLowerCase())
      await pass(12)
      expect(await inbox(P.editor)).toHaveLength(2)
    })

    test('who finds out first that the sign-in ended does not matter: when it is the sync of the files, the person is told as well, once', async () => {
      await ready()
      held(place(), 'Weekly one')
      await pass(12)
      const [source] = (await w.t.admin`select id from knowledge_sources where org_id = ${A} and connection_id = ${connection.id}`) as Array<{ id: string }>
      for (let i = 0; i < 20 && (await pass(1)).length === 0; i++);
      place().signIn.signOut(P.editor.email.toLowerCase())
      expect((await call(P.admin, 'POST', `/knowledge-sources/${source!.id}/sync`, {})).status).toBeLessThan(300)
      expect(await pass(1)).toEqual([])
      expect((await mine(P.editor)).places).toMatchObject([{ signIn: 'ended' }])
      expect((await pass(20)).map((l) => l.result)).toEqual(['signed_out'])
      expect(await inbox(P.editor)).toEqual([{ type: 'specs.meeting.sign_in', payload: expect.objectContaining({ system: kind }) }])
      // the file stays as it is
      expect(await came()).toHaveLength(1)
    })

    test('an access that ends before its time is renewed; a place that does not answer is asked later, and one that asks for time gets it', async () => {
      await ready()
      place().signIn.endAccess(P.editor.email.toLowerCase())
      held(place(), 'Weekly one')
      await pass(12)
      expect(await came()).toHaveLength(1)
      const host = { teams_meetings: 'graph.microsoft.com', zoom_meetings: 'api.zoom.us', google_meet: 'www.googleapis.com' }[kind]
      server.fail({ host, times: 100 }, { kind: 'status', status: 503 })
      held(place(), 'Weekly two')
      const looks = await pass(12)
      expect(looks.length).toBeGreaterThan(0)
      expect(new Set(looks.map((l) => l.result)).has('ok')).toBe(false)
      server.clearFaults()
      await pass(12)
      expect(await came()).toHaveLength(2)
      server.fail({ host, times: 1 }, { kind: 'status', status: 429, retryAfter: 1800 })
      held(place(), 'Weekly three')
      const busy = await pass(6)
      expect(busy.map((l) => l.result)).toContain('busy')
      server.forget()
      await pass(20)
      expect(server.seen.filter((s) => s.host === host)).toEqual([])
      await pass(12)
      expect(await came()).toHaveLength(3)
      expect(await inbox(P.editor)).toEqual([])
    })

    test('the time that a place asks for is for looks and syncs alike: neither asks it because the other one was told', async () => {
      await ready()
      held(place(), 'Weekly one')
      await pass(12)
      // Google has the calendar and the transcripts at two addresses
      const hosts = { teams_meetings: ['graph.microsoft.com'], zoom_meetings: ['api.zoom.us'], google_meet: ['www.googleapis.com', 'meet.googleapis.com'] }[kind]
      const [source] = (await w.t.admin`select id from knowledge_sources where org_id = ${A} and connection_id = ${connection.id}`) as Array<{ id: string }>
      const syncNow = async () => expect((await call(P.admin, 'POST', `/knowledge-sources/${source!.id}/sync`, {})).status).toBeLessThan(300)
      const asked = () => server.seen.filter((s) => hosts.includes(s.host)).map((s) => s.status)

      server.fail({ host: hosts[0]!, times: 1 }, { kind: 'status', status: 429, retryAfter: 1800 })
      held(place(), 'Weekly two')
      expect((await pass(6, 'looks')).map((l) => l.result)).toContain('busy')
      server.forget()
      await syncNow()
      await pass(20)
      expect(asked()).toEqual([])
      await pass(16)
      expect(await came()).toHaveLength(2)

      // now it is the sync that is told, for all that it asks at the same moment
      server.forget()
      server.fail({ host: hosts.at(-1)!, times: 99 }, { kind: 'status', status: 429, retryAfter: 1800 })
      await syncNow()
      await pass(1, 'files')
      expect([...new Set(asked())]).toEqual([429])
      server.clearFaults()
      held(place(), 'Weekly three')
      server.forget()
      expect(await pass(25)).toEqual([])
      expect(asked()).toEqual([])
      await pass(20)
      expect(await came()).toHaveLength(3)
    })

    test('disconnecting ends it all: the sign-in here and there, the choices, and the files as the person says', async () => {
      await ready()
      held(place(), 'Weekly one')
      await pass(12)
      const fileId = (await came())[0]!.id
      const own = held(place(), 'Weekly two')
      expect((await mine(P.editor)).places).toMatchObject([{ choices: 1, files: 1 }])
      expect(ok(await call(P.editor, 'DELETE', `/meeting-accounts/${connection.id}?files=keep`))).toEqual({ deleted: 0, kept: 1 })
      if (kind !== 'teams_meetings') expect(place().signIn.signedIn()).toEqual([])
      expect(await mine(P.editor)).toMatchObject({ places: [{ signIn: 'needed', choices: 0, files: 0 }], choices: [], waiting: [], recent: [] })
      server.forget()
      await pass(20)
      expect(server.requests).toBe(0)
      expect((await came()).map((f) => f.id)).toEqual([fileId])
      own.isGone = true

      // again, and this time the files go too
      expect(await signedIn(P.editor, connection)).toBe('ok')
      ok(await choose(P.editor, { kind: 'words', connectionId: connection.id, words: 'weekly', isPrivate: false, everyoneKnows: true, outsideKnow: false }), 201)
      await pass(1)
      held(place(), 'Weekly four')
      await pass(12)
      expect(await came()).toHaveLength(2)
      expect(ok(await call(P.editor, 'DELETE', `/meeting-accounts/${connection.id}?files=delete`))).toEqual({ deleted: 1, kept: 0 })
      expect((await came()).map((f) => f.id)).toEqual([fileId])
      // twice is the same as once
      expect(ok(await call(P.editor, 'DELETE', `/meeting-accounts/${connection.id}?files=delete`))).toEqual({ deleted: 0, kept: 0 })
    })
  })
}
