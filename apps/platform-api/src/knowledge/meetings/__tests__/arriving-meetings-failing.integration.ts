/**
 * SWI-3 (#2273): the ways in which Teams, Zoom and Google Meet say no or nothing at all, with the words, numbers and headers that they document.
 * For each: what the person's page is told (the web app has a sentence with what to do for every one of these words, `arrivals.test.tsx`), that
 * no other meeting is kept back by it, and that the meeting comes once what was wrong is mended.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { KnowledgeConnection, MeetingConnectionKind } from '@nexgile/platform-client'
import type { FakeMeeting, FakeMeetingPlace } from '../../../../test/fakes/fake-meetings.ts'
import { A, P, w } from '../../__tests__/sync-world.ts'
import { lookForDue } from '../look.ts'
import { askedForTime } from '../store.ts'
import {
  answer, back, call, came, CARLA, choose, CLIENT, closeMeetingsWorld, connect, DAY, expectNoWord, fakes, held, HOUR, inbox, KINDS, look, MINUTE, mine, nothingThere, ok, openMeetingsWorld, PLACES, REDIRECT, runDue, SAID, server, signedIn, signInAt, stayHere, T,
} from './meetings-world.ts'

setDefaultTimeout(120_000)
beforeAll(() => openMeetingsWorld('km-failing'), 120_000)
afterAll(closeMeetingsWorld)
beforeEach(nothingThere)
afterEach(() => expectNoWord(['Weekly', 'refund', 'Carla', '@', 'made-up-meetings-secret', 'another-made-up-secret', ...Object.values(PLACES).flatMap((place) => fakes[place].signIn.issued)]))

let connection: KnowledgeConnection
const HOST: Readonly<Record<MeetingConnectionKind, string>> = { teams_meetings: 'graph.microsoft.com', zoom_meetings: 'api.zoom.us', google_meet: 'www.googleapis.com' }
const TOKENS: Readonly<Record<MeetingConnectionKind, string>> = { teams_meetings: 'login.microsoftonline.com', zoom_meetings: 'zoom.us', google_meet: 'oauth2.googleapis.com' }

/** The Editor signed in and chose the meetings with "weekly" in their name; the first look is over. */
async function ready(kind: MeetingConnectionKind): Promise<FakeMeetingPlace> {
  connection = await connect(kind)
  expect(await signedIn(P.editor, connection)).toBe('ok')
  ok(await choose(P.editor, { kind: 'words', connectionId: connection.id, words: 'weekly', isPrivate: false, everyoneKnows: true, outsideKnow: false }), 201)
  await looks(1)
  return fakes[PLACES[kind]]
}
/** So many looks, one every five minutes, and the files that they brought. */
async function looks(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    w.clock.now += 5 * MINUTE
    await lookForDue(look)
    await runDue('looks')
  }
  await runDue('files')
}
async function after(ms: number): Promise<void> {
  w.clock.now += ms
  await stayHere()
  await looks(2)
}
const page = async () => {
  const { places, waiting, recent } = await mine(P.editor)
  const [place] = places
  return { signIn: place!.signIn, problem: place!.problem ?? null, meetings: Object.fromEntries([...waiting, ...recent].map((m) => [m.name, m.reason ? `${m.state}/${m.reason}` : m.state])) }
}
const names = async () => (await came()).map((f) => f.name.split(/[,.]/)[0]).sort()

describe('while somebody signs in', () => {
  const begin = async (kind: MeetingConnectionKind) => {
    connection = await connect(kind)
    return fakes[PLACES[kind]]
  }
  for (const kind of KINDS) {
    test(`${kind}: the person says no`, async () => {
      await begin(kind)
      expect(await signedIn(P.editor, connection, { as: null })).toBe('denied')
      expect(await page()).toMatchObject({ signIn: 'needed' })
    })

    test(`${kind}: the code is not good any more`, async () => {
      const place = await begin(kind)
      const back1 = place.answer(await signInAt(P.editor, connection.id), P.editor.email)
      server.fail({ host: TOKENS[kind], times: 1 }, { kind: 'status', status: 400, body: { error: 'invalid_grant', error_description: 'The code has expired.', ...(kind === 'teams_meetings' ? { error_codes: [70008] } : {}) } })
      expect(await back(P.editor, back1)).toBe('error')
      expect(await page()).toMatchObject({ signIn: 'needed' })
      expect(await signedIn(P.editor, connection)).toBe('ok')
    })

    test(`${kind}: the secret of the app is another one by now: the person is told, and an Admin sees it at the connection`, async () => {
      const place = await begin(kind)
      place.app({ id: CLIENT.id, secret: 'another-made-up-secret', redirect: REDIRECT, mayAlone: [] })
      expect(await signedIn(P.editor, connection)).toBe('error')
      const seen = ok(await call(P.admin, 'GET', '/knowledge-connections')).connections.find((c: KnowledgeConnection) => c.id === connection.id)
      expect(seen).toMatchObject({ state: 'failing', lastErrorCode: 'credential_refused' })
      ok(await call(P.admin, 'PUT', `/knowledge-connections/${connection.id}/credential`, { credential: { people: { clientId: CLIENT.id, clientSecret: 'another-made-up-secret' } } }))
      expect(await signedIn(P.editor, connection)).toBe('ok')
    })
  }

  for (const [kind, right] of [['teams_meetings', 'OnlineMeetingTranscript.Read.All'], ['google_meet', 'https://www.googleapis.com/auth/meetings.space.readonly']] as const) {
    test(`${kind}: the person leaves out a right`, async () => {
      await begin(kind)
      expect(await signedIn(P.editor, connection, { withholds: [right] })).toBe('denied')
      expect(await page()).toMatchObject({ signIn: 'needed' })
    })
  }

  test('Microsoft: an administrator has to agree first', async () => {
    const place = await begin('teams_meetings')
    const answered = new URL(place.answer(await signInAt(P.editor, connection.id), null))
    answered.searchParams.set('error', 'consent_required')
    answered.searchParams.set('error_description', 'AADSTS65001: The user or administrator has not consented to use the application.')
    expect(await back(P.editor, answered.href)).toBe('denied')
  })

  test('it takes longer than ten minutes', async () => {
    const place = await begin('zoom_meetings')
    const answered = place.answer(await signInAt(P.editor, connection.id), P.editor.email)
    w.clock.now += 11 * MINUTE
    expect(await back(P.editor, answered)).toBe('expired')
  })
})

interface Failing {
  name: string
  kinds: readonly MeetingConnectionKind[]
  begins(place: FakeMeetingPlace, kind: MeetingConnectionKind): void
  /** What the page says meanwhile. */
  says: { signIn?: string; problem?: string | null }
  ends(place: FakeMeetingPlace, kind: MeetingConnectionKind): void | Promise<unknown>
  /** So long after the end of it the meeting is here. */
  waits?: number
  told?: number
}
/** About all of a person's meetings at the place. */
const OF_THE_PLACE: readonly Failing[] = [
  { name: 'the person was signed out there', kinds: KINDS, begins: (p) => p.signIn.signOut(P.editor.email.toLowerCase()), says: { signIn: 'ended' }, ends: async () => expect(await signedIn(P.editor, connection)).toBe('ok'), told: 1 },
  { name: 'the access ends before its time, and is renewed', kinds: KINDS, begins: (p) => p.signIn.endAccess(P.editor.email.toLowerCase()), says: { signIn: 'done', problem: null }, ends: () => undefined },
  {
    name: 'the secret of the app has run out',
    kinds: KINDS,
    begins(p) {
      p.app({ id: CLIENT.id, secret: 'another-made-up-secret', redirect: REDIRECT, mayAlone: [] })
      p.signIn.endAccess(P.editor.email.toLowerCase())
    },
    says: { signIn: 'done', problem: 'app_refused' },
    ends: async () => ok(await call(P.admin, 'PUT', `/knowledge-connections/${connection.id}/credential`, { credential: { people: { clientId: CLIENT.id, clientSecret: 'another-made-up-secret' } } })),
  },
  { name: 'too many requests, with the time in seconds', kinds: KINDS, begins: (_, kind) => void server.fail({ host: HOST[kind], times: Infinity }, { kind: 'status', status: 429, retryAfter: 600 }), says: { problem: 'too_many_requests' }, ends: () => server.clearFaults(), waits: 10 * MINUTE },
  { name: 'too many requests, with a date', kinds: KINDS, begins: (_, kind) => void server.fail({ host: HOST[kind], times: Infinity }, { kind: 'status', status: 429, retryAfter: new Date(w.clock.now + 30 * MINUTE).toUTCString() }), says: { problem: 'too_many_requests' }, ends: () => server.clearFaults(), waits: HOUR },
  { name: 'too many requests, counted by the place itself', kinds: KINDS, begins: (p) => void (p.mostAMinute = 0), says: { problem: 'too_many_requests' }, ends: (p) => void (p.mostAMinute = 1000), waits: 10 * MINUTE },
  { name: 'an error of the place', kinds: KINDS, begins: (_, kind) => void server.fail({ host: HOST[kind], times: Infinity }, { kind: 'status', status: 500 }), says: { problem: 'unreachable' }, ends: () => server.clearFaults() },
  { name: 'the place is closed for a while', kinds: KINDS, begins: (_, kind) => void server.fail({ host: HOST[kind], times: Infinity }, { kind: 'status', status: 503, retryAfter: 300 }), says: { problem: 'unreachable' }, ends: () => server.clearFaults() },
  { name: 'nobody answers in time', kinds: KINDS, begins: (_, kind) => void server.fail({ host: HOST[kind], times: 99 }, { kind: 'slow', ms: 2_500 }), says: { problem: 'unreachable' }, ends: () => server.clearFaults() },
  { name: 'the line is cut in the middle of an answer', kinds: KINDS, begins: (_, kind) => void server.fail({ host: HOST[kind], times: 99 }, { kind: 'cut', afterBytes: 20 }), says: { problem: 'unreachable' }, ends: () => server.clearFaults() },
  { name: 'the answer is a page of a web site', kinds: KINDS, begins: (_, kind) => void server.fail({ host: HOST[kind], times: 99 }, { kind: 'status', status: 200, headers: { 'content-type': 'text/html' }, body: '<html>Back soon</html>' }), says: { problem: 'unreachable' }, ends: () => server.clearFaults() },
  { name: 'the calendar is not turned on in the app', kinds: ['google_meet'], begins: (p) => void p.off.add('calendar'), says: { problem: 'api_disabled' }, ends: (p) => void p.off.clear() },
  { name: 'the meetings are not turned on in the app', kinds: ['google_meet'], begins: (p) => void p.off.add('meet'), says: { problem: 'api_disabled' }, ends: (p) => void p.off.clear() },
  { name: 'a rule of the company keeps programs out', kinds: ['teams_meetings', 'google_meet'], begins: (p) => void (p.keepsOut = true), says: { problem: 'policy_blocked' }, ends: (p) => void (p.keepsOut = false) },
  { name: 'a right was taken away', kinds: KINDS, begins: (_, kind) => void server.fail({ host: HOST[kind], times: Infinity }, { kind: 'status', ...LACKS[kind] }), says: { problem: 'rights_missing' }, ends: () => server.clearFaults() },
  { name: 'the account has no calendar, or no recordings in the cloud', kinds: KINDS, begins: (p) => void p.without.add(P.editor.email.toLowerCase()), says: { problem: 'account_lacks' }, ends: (p) => void p.without.clear() },
]
/** What each says to a token without the right: from their pages on errors. */
const LACKS: Readonly<Record<MeetingConnectionKind, { status: number; body: object }>> = {
  teams_meetings: { status: 403, body: { error: { code: 'ErrorAccessDenied', message: 'Access is denied. Check credentials and try again.', innerError: { date: '2026-12-31T00:00:00', 'request-id': 'a', 'client-request-id': 'a' } } } },
  zoom_meetings: { status: 400, body: { code: 4711, message: 'Invalid access token, does not contain scopes:[cloud_recording:read:list_user_recordings].' } },
  google_meet: { status: 403, body: { error: { code: 403, message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', domain: 'googleapis.com' }] } } },
}

describe('of a place', () => {
  for (const failing of OF_THE_PLACE) {
    for (const kind of failing.kinds) {
      test(`${kind}: ${failing.name}`, async () => {
        const place = await ready(kind)
        failing.begins(place, kind)
        held(place, 'Weekly')
        await looks(1)
        expect(await page()).toMatchObject(failing.says)
        if (failing.says.problem || failing.says.signIn === 'ended') expect(await names()).toEqual([])
        await failing.ends(place, kind)
        if (failing.waits) w.clock.now += failing.waits
        await looks(2)
        expect(await page()).toEqual({ signIn: 'done', problem: null, meetings: { Weekly: 'taken' } })
        expect(await names()).toEqual(['Weekly'])
        expect((await inbox(P.editor)).map((n) => n.type)).toEqual(Array(failing.told ?? 0).fill('specs.meeting.sign_in'))
      })
    }
  }
})

describe('while a look is at work (#2506)', () => {
  /** The look whose time it is; `meanwhile` happens as it first asks `host`. */
  async function lookWith(host: string, meanwhile: () => Promise<unknown>): Promise<void> {
    const { connections } = look
    const { fetch } = connections.fetchRules!
    let isDone = false
    look.connections = {
      ...connections,
      fetchRules: {
        ...connections.fetchRules,
        async fetch(...asked: Parameters<NonNullable<typeof fetch>>) {
          if (!isDone && new URL(asked[0]).hostname === host) {
            isDone = true
            await meanwhile()
          }
          return fetch!(...asked)
        },
      },
    } as typeof connections
    try {
      await looks(1)
    } finally {
      look.connections = connections
    }
    expect(isDone).toBe(true)
  }
  /** The next minute: whether somebody is looked for in it. */
  async function nextMinute(): Promise<number> {
    w.clock.now += MINUTE
    await lookForDue(look)
    const { length } = await runDue('looks')
    await runDue('files')
    return length
  }

  for (const kind of KINDS) {
    test(`${kind}: whoever signs in again while the look still finds them signed out is signed in, is not asked to do it again, and their meeting comes`, async () => {
      const place = await ready(kind)
      held(place, 'Weekly')
      place.signIn.signOut(P.editor.email.toLowerCase())
      await lookWith(TOKENS[kind], async () => expect(await signedIn(P.editor, connection)).toBe('ok'))
      expect(await page()).toMatchObject({ signIn: 'done', problem: null })
      expect(await nextMinute()).toBe(1)
      await looks(1)
      expect(await page()).toEqual({ signIn: 'done', problem: null, meetings: { Weekly: 'taken' } })
      expect(await names()).toEqual(['Weekly'])
      expect(await inbox(P.editor)).toEqual([])
    })
  }

  test('one more choice: what it is for is looked for in the next minute, not in five', async () => {
    const place = await ready('zoom_meetings')
    await lookWith(HOST.zoom_meetings, async () => {
      ok(await choose(P.editor, { kind: 'words', connectionId: connection.id, words: 'planning', isPrivate: false, everyoneKnows: true, outsideKnow: false }), 201)
      w.clock.now += 1000
      held(place, 'Planning')
    })
    expect(await nextMinute()).toBe(1)
    expect((await page()).meetings).toHaveProperty('Planning')
    expect(await nextMinute()).toBeLessThanOrEqual(1)
  })

  test('the place asked for time when the files were read: the look that ends meanwhile does not take that time away', async () => {
    await ready('zoom_meetings')
    await lookWith(HOST.zoom_meetings, () => w.t.db.withOrg(A, (tx) => askedForTime(tx, connection.id, P.editor.userId, new Date(w.clock.now + 20 * MINUTE)), { userId: P.editor.userId }))
    expect(await page()).toMatchObject({ problem: 'too_many_requests' })
    for (let i = 0; i < 3; i++) {
      w.clock.now += 6 * MINUTE
      await lookForDue(look)
      expect(await runDue('looks')).toEqual([])
    }
    w.clock.now += 3 * MINUTE
    await looks(1)
    expect(await page()).toMatchObject({ problem: null })
  })
})

const partOf = (meeting: FakeMeeting) => new RegExp(meeting.stretches[0]!.id)

describe('of one meeting: the others come', () => {
  /** A meeting that something is wrong with, and one with nothing wrong. */
  async function two(kind: MeetingConnectionKind, over: Parameters<typeof held>[2] = {}, before?: (place: FakeMeetingPlace) => void) {
    const place = await ready(kind)
    before?.(place)
    const bad = held(place, 'Weekly bad', { endedMinutesAgo: 1, ...over })
    held(place, 'Weekly good')
    return { place, bad }
  }

  test('Teams: programs get no transcripts, and later they do: both come by themselves', async () => {
    const { place } = await two('teams_meetings', {}, (p) => void (p.rule = 'GraphAccessToTranscriptsDisabled'))
    await looks(2)
    expect(await page()).toMatchObject({ problem: null, meetings: { 'Weekly bad': 'refused/not_allowed_there', 'Weekly good': 'refused/not_allowed_there' } })
    await after(3 * DAY)
    expect(await names()).toEqual([])
    place.rule = null
    await after(13 * HOUR)
    expect(await names()).toEqual(['Weekly bad', 'Weekly good'])
  })

  test('Teams: programs are not told who spoke: the words come without names, once the person says that people from outside know', async () => {
    const { place } = await two('teams_meetings', {}, (p) => void (p.rule = 'SpeakerAttributionNotAllowed'))
    await looks(2)
    const { waiting } = await mine(P.editor)
    expect(waiting.map((m) => [m.name, m.state, m.outside]).sort()).toEqual([['Weekly bad', 'outside', null], ['Weekly good', 'outside', null]])
    ok(await answer(P.editor, waiting[0]!, { answer: 'take', everyoneKnows: true, outsideKnow: true }))
    await looks(2)
    const [file] = await came()
    expect(file!.text).toContain('Up to 1,000 the team decides.')
    expect(file!.text).not.toMatch(/Eddie|Mia/)
    expect(place.rule).toBe('SpeakerAttributionNotAllowed')
  })

  for (const kind of ['teams_meetings', 'google_meet'] as const) {
    test(`${kind}: the person may not read the transcript, and later they may`, async () => {
      const { bad } = await two(kind, { by: T.mia, with: [T.editor], closedTo: [P.editor.email] })
      await looks(2)
      expect(await page()).toMatchObject({ problem: null, meetings: { 'Weekly bad': 'refused/closed_there', 'Weekly good': 'taken' } })
      ;(bad as { closedTo: ReadonlySet<string> }).closedTo = new Set()
      await after(DAY)
      expect(await names()).toEqual(['Weekly bad', 'Weekly good'])
    })
  }

  for (const kind of KINDS) {
    test(`${kind}: it is deleted there before its transcript came`, async () => {
      const { bad } = await two(kind, { lines: null })
      fakes[PLACES[kind]].write(bad, SAID, { isReady: false })
      await looks(2)
      expect((await page()).meetings['Weekly bad']).toBe('waiting')
      bad.isGone = true
      if (kind === 'google_meet') {
        // Google leaves it out of its lists and says no more: after its day it is not among them here either
        await after(26 * HOUR)
        expect((await page()).meetings).toEqual({ 'Weekly good': 'taken' })
        return
      }
      await looks(2)
      expect(await page()).toMatchObject({ meetings: { 'Weekly bad': 'refused/gone', 'Weekly good': 'taken' } })
    })

    test(`${kind}: its transcript gives an error each time: after a day the page says so, and it comes when that is over`, async () => {
      const { bad } = await two(kind)
      server.fail({ path: partOf(bad), times: Infinity }, { kind: 'status', status: 500 })
      await looks(3)
      expect(await page()).toMatchObject({ problem: null, meetings: { 'Weekly bad': 'waiting', 'Weekly good': 'taken' } })
      await after(26 * HOUR)
      expect((await page()).meetings['Weekly bad']).toBe('refused/unreadable')
      server.clearFaults()
      await after(13 * HOUR)
      expect(await names()).toEqual(['Weekly bad', 'Weekly good'])
    })

    test(`${kind}: three in a row are no longer about the meetings: the look ends, the page says that the place does not answer, and all of them come later`, async () => {
      const place = await ready(kind)
      const all = ['a', 'b', 'c', 'd', 'e'].map((n) => held(place, `Weekly ${n}`))
      server.fail({ path: new RegExp(all.map((m) => m.stretches[0]!.id).join('|')), times: Infinity }, { kind: 'status', status: 500 })
      await looks(1)
      expect(await page()).toMatchObject({ problem: 'unreachable' })
      expect(await names()).toEqual([])
      server.clearFaults()
      await looks(4)
      expect(await page()).toMatchObject({ problem: null })
      expect(await names()).toEqual(all.map((_, i) => `Weekly ${'abcde'[i]}`))
    })

    test(`${kind}: the place gives an error once, when the files are read: that ends no reading, and both come`, async () => {
      await two(kind)
      for (let i = 0; i < 3; i++) {
        w.clock.now += 5 * MINUTE
        await lookForDue(look)
        await runDue('looks')
      }
      expect((await page()).meetings).toEqual({ 'Weekly bad': 'taken', 'Weekly good': 'taken' })
      expect(await names()).toEqual([])
      // the question about one of the two, whichever comes first: what there is to read of a meeting, not its words
      server.fail({ host: kind === 'google_meet' ? 'meet.googleapis.com' : HOST[kind], times: 1 }, { kind: 'status', status: 500 })
      await runDue('files')
      expect(await page()).toMatchObject({ problem: null })
      expect(await names()).toEqual(['Weekly bad', 'Weekly good'])
    })

    test(`${kind}: nobody said a word in it`, async () => {
      await two(kind, { lines: [] })
      await looks(2)
      expect((await page()).meetings['Weekly bad']).toBe('waiting')
      await after(26 * HOUR)
      expect(await page()).toMatchObject({ meetings: { 'Weekly bad': 'none', 'Weekly good': 'taken' } })
      expect(await names()).toEqual(['Weekly good'])
    })

    test(`${kind}: it is still being written after an hour, and never gets done`, async () => {
      const { bad } = await two(kind, { lines: null })
      fakes[PLACES[kind]].write(bad, SAID, { isReady: false })
      await after(HOUR)
      expect(await page()).toMatchObject({ meetings: { 'Weekly bad': 'waiting', 'Weekly good': 'taken' } })
      await after(3 * DAY)
      expect((await page()).meetings['Weekly bad']).toBe('none')
    })
  }

  // Zoom lists a meeting when its recording is there, and then says that the transcript is still being written
  for (const kind of ['teams_meetings', 'google_meet'] as const) {
    test(`${kind}: the place lists it only when its day is almost over: its transcript is waited for all the same`, async () => {
      const place = await ready(kind)
      await after(DAY)
      const late = held(place, 'Weekly late', { endedMinutesAgo: 23 * 60 + 30, lines: null })
      await looks(1)
      expect((await page()).meetings['Weekly late']).toBe('waiting')
      await after(HOUR)
      expect((await page()).meetings['Weekly late']).toBe('waiting')
      place.write(late, SAID)
      await looks(2)
      expect((await page()).meetings['Weekly late']).toBe('taken')
    })
  }

  test('its text is larger than anybody can say', async () => {
    const { bad } = await two('zoom_meetings')
    server.fail({ path: new RegExp(`download/${bad.stretches[0]!.id}$`), times: Infinity }, { kind: 'status', status: 200, headers: { 'content-type': 'text/vtt' }, body: `WEBVTT\n\n${'x'.repeat(21 * 1024 * 1024)}` })
    await looks(2)
    expect(await page()).toMatchObject({ problem: null, meetings: { 'Weekly bad': 'waiting', 'Weekly good': 'taken' } })
  })

  test('Zoom: the plan does not say who was there, so the person is asked; an answer of theirs brings it', async () => {
    await two('zoom_meetings', {}, (p) => void (p.hidesPeople = true))
    await looks(2)
    const { waiting } = await mine(P.editor)
    expect(waiting.map((m) => [m.name, m.outside]).sort()).toEqual([['Weekly bad', null], ['Weekly good', null]])
    ok(await answer(P.editor, waiting.find((m) => m.name === 'Weekly bad')!, { answer: 'take', everyoneKnows: true, outsideKnow: true }))
    await looks(2)
    expect(await names()).toEqual(['Weekly bad'])
  })

  test('Zoom: who was there is counted only after a while: nobody from outside is read out of a list that is not finished', async () => {
    await two('zoom_meetings', { with: [CARLA] }, (p) => void (p.countsAfterMs = 40 * MINUTE))
    await looks(3)
    expect(await page()).toMatchObject({ meetings: {} })
    await looks(8)
    expect(await page()).toMatchObject({ problem: null, meetings: { 'Weekly bad': 'outside', 'Weekly good': 'taken' } })
  })
})
