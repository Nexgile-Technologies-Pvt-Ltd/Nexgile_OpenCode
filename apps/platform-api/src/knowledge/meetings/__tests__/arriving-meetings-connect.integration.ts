/**
 * How an Admin makes Nexgile known at Teams, Zoom or Google Meet (KNW-6, #1945): what is checked and what is wrong with an app, who may, which
 * hosts are called, and what a new secret, another app and a place that refuses mean for the people who are signed in.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { MeetingConnectionKind } from '@nexgile/platform-client'
import { mayCall } from '../../connections/kinds.ts'
import { P, w, A } from '../../__tests__/sync-world.ts'
import {
  at, bodyFor, call, came, choose, CLIENT, closeMeetingsWorld, connect, expectNoWord, fakes, held, inbox, KINDS, mine, net, nothingThere, off, ok, openMeetingsWorld, pass, PLACES, REDIRECT, refusal, server, signedIn, signInAt,
} from './meetings-world.ts'

setDefaultTimeout(120_000)
beforeAll(() => openMeetingsWorld('km-connect'), 120_000)
afterAll(closeMeetingsWorld)
beforeEach(nothingThere)
afterEach(() => expectNoWord(['made-up-meetings-secret', 'another-made-up-secret']))

const create = (body: object, who = P.admin) => call(who, 'POST', '/knowledge-connections', body)
const credentialOf = (clientId: string, clientSecret?: string) => ({ people: { clientId, ...(clientSecret ? { clientSecret } : {}) } })
const words = (connectionId: string) => ({ kind: 'words', connectionId, words: 'weekly', isPrivate: false, everyoneKnows: true, outsideKnow: false }) as const
const path = (id: string, rest = '') => `/knowledge-connections/${id}${rest}`

for (const kind of KINDS) {
  describe(kind, () => {
    test('a wrong secret, an app that is not there and a body that is none are refused, each with what is wrong', async () => {
      const wrong = await create(bodyFor(kind, { credential: credentialOf(CLIENT.id, 'another-made-up-secret') }))
      expect([wrong.status, wrong.body.error.details]).toEqual([400, [expect.objectContaining({ path: 'credential.people.clientSecret', reason: 'credential_refused' })]])
      const unknown = await create(bodyFor(kind, { credential: credentialOf('no-such-app', CLIENT.secret) }))
      expect(unknown.status).toBe(400)
      for (const body of [
        bodyFor(kind, { credential: credentialOf(CLIENT.id) }), bodyFor(kind, { credential: { people: {} } }), bodyFor(kind, { credential: { open: true } }), bodyFor(kind, { credential: { token: 'x'.repeat(40) } }), bodyFor(kind, { credential: { secret: CLIENT.secret } }),
        bodyFor(kind, { places: ['all'] }), bodyFor(kind, { address: 'https://evil.test' }), kind === 'teams_meetings' ? bodyFor(kind, { tenant: 'https://evil.test/' }) : bodyFor(kind, { tenant: 'acme-meetings.onmicrosoft.com' }),
      ]) expect([JSON.stringify(body), (await create(body)).status]).toEqual([JSON.stringify(body), 400])
      expect((await call(P.admin, 'GET', '/knowledge-connections')).text).not.toContain('Meetings ')
    })

    test('a new secret of the same app changes nothing for who is signed in; with another app everybody signs in again, and what is chosen stays', async () => {
      const connection = await connect(kind)
      expect(await signedIn(P.editor, connection)).toBe('ok')
      ok(await choose(P.editor, words(connection.id)), 201)
      await pass(1)
      const place = fakes[PLACES[kind]]
      expect((await call(P.admin, 'PUT', path(connection.id, '/credential'), { credential: credentialOf(CLIENT.id, 'another-made-up-secret') })).status).toBe(400)
      place.app({ id: CLIENT.id, secret: 'another-made-up-secret', redirect: REDIRECT, mayAlone: [] })
      ok(await call(P.admin, 'PUT', path(connection.id, '/credential'), { credential: credentialOf(CLIENT.id, 'another-made-up-secret') }))
      expect((await mine(P.editor)).places).toMatchObject([{ signIn: 'done', choices: 1 }])
      held(place, 'Weekly')
      await pass(12)
      expect(await came()).toHaveLength(1)

      place.app({ id: 'another-app', secret: 'another-made-up-secret', redirect: REDIRECT, mayAlone: [] })
      ok(await call(P.admin, 'PUT', path(connection.id, '/credential'), { credential: credentialOf('another-app', 'another-made-up-secret') }))
      expect((await mine(P.editor)).places).toMatchObject([{ signIn: 'needed', choices: 1 }])
      held(place, 'Weekly two')
      await pass(12)
      expect(await came()).toHaveLength(1)
      expect(await signedIn(P.editor, connection)).toBe('ok')
      await pass(12)
      expect(await came()).toHaveLength(2)
    })

    test('the page of the place is on its own address, and an answer that was not asked for signs nobody in', async () => {
      const connection = await connect(kind)
      const page = new URL(await signInAt(P.editor, connection.id))
      expect(page.origin).toBe({ teams_meetings: 'https://login.microsoftonline.com', zoom_meetings: 'https://zoom.us', google_meet: 'https://accounts.google.com' }[kind])
      expect(page.href).not.toContain(CLIENT.secret)
      const answered = fakes[PLACES[kind]].answer(page.href, P.editor.email)
      // somebody else's browser with this answer, and the answer once more
      const { back } = await import('./meetings-world.ts')
      expect(await back(P.owner, answered)).not.toBe('ok')
      expect((await mine(P.owner)).places).toMatchObject([{ signIn: 'needed' }])
      expect(await signedIn(P.editor, connection)).toBe('ok')
      expect(await back(P.editor, answered)).not.toBe('ok')
    })
  })
}

test('Teams: a tenant that is not there; an app that may read without anybody is told to be more than it needs', async () => {
  const unknown = await create(bodyFor('teams_meetings', { tenant: 'no-such-company.onmicrosoft.com' }))
  expect(unknown.status).toBe(400)
  fakes.teams.app({ ...CLIENT, redirect: REDIRECT, mayAlone: ['OnlineMeetingTranscript.Read.All', 'Calendars.Read'] })
  const excess = await create(bodyFor('teams_meetings'))
  expect([excess.status, excess.body.error.details.reason, [...excess.body.error.details.rights].sort()]).toEqual([409, 'excess_rights', ['Calendars.Read', 'OnlineMeetingTranscript.Read.All']])
  expect((await connect('teams_meetings', { acceptExcessRights: true })).excessRights).toHaveLength(2)
})

test('only an Owner or Admin connects one, and nobody while the switch is off; nothing of the other organisation is found', async () => {
  for (const who of [P.editor, P.viewer]) expect((await create(bodyFor('zoom_meetings'), who)).status).toBe(403)
  const refused = await call(P.admin, 'POST', '/knowledge-connections', bodyFor('zoom_meetings'), { on: off })
  expect(refusal(refused).slice(0, 2)).toEqual([403, 'feature_disabled'])
  const connection = await connect('zoom_meetings')
  for (const [method, rest, body] of [['GET', ''], ['PATCH', '', { name: 'Mine' }], ['POST', '/pause'], ['POST', '/check'], ['PUT', '/credential', { credential: credentialOf(CLIENT.id, CLIENT.secret) }], ['DELETE', '?copies=delete']] as const) {
    expect([method, rest, (await call(P.outsider, method, path(connection.id, rest), body)).status]).toEqual([method, rest, 404])
  }
  // places and sources are chosen by nobody for all: a person chooses their own
  for (const [method, rest, body] of [['GET', '/places'], ['POST', '/places', { query: 'Weekly' }]] as const) expect((await call(P.admin, method, path(connection.id, rest), body)).status).toBeGreaterThanOrEqual(400)
  expect(ok(await call(P.admin, 'POST', path(connection.id, '/check'))).connection).toMatchObject({ state: 'ok', lastErrorCode: null })
})

test('the secret is in no answer; the hosts of a place are the ones that are listed', async () => {
  const connection = await connect('google_meet')
  for (const answered of [await call(P.admin, 'GET', '/knowledge-connections'), await call(P.admin, 'GET', path(connection.id)), await call(P.editor, 'GET', at())]) expect(answered.text).not.toContain(CLIENT.secret)
  const [row] = (await w.t.admin`select config::text as config, credential_encrypted::text as kept from knowledge_connections where org_id = ${A}`) as Array<{ config: string; kept: string }>
  expect(`${row!.config}${row!.kept}`).not.toContain(CLIENT.secret)
  const config: Parameters<typeof mayCall>[1] = { places: [] }
  const allowed: Record<MeetingConnectionKind, string[]> = {
    teams_meetings: ['login.microsoftonline.com', 'graph.microsoft.com'], zoom_meetings: ['zoom.us', 'api.zoom.us', 'us02web.zoom.us'], google_meet: ['oauth2.googleapis.com', 'www.googleapis.com', 'meet.googleapis.com'],
  }
  const hosts = [...Object.values(allowed).flat(), 'zoom.us.evil.test', 'evilzoom.us', 'evil.test', '127.0.0.1', 'graph.microsoft.com.evil.test']
  for (const kind of KINDS) expect(hosts.filter((host) => mayCall(kind, config, host))).toEqual(allowed[kind])
})

test('what a place refuses is said, and changes nothing here', async () => {
  const connection = await connect('google_meet')
  expect(await signedIn(P.editor, connection)).toBe('ok')
  const refusedWith = async (status: number, reason: string) => {
    const back = server.fail({ host: 'www.googleapis.com', times: 100 }, { kind: 'status', status, body: { error: { code: status, message: 'Refused.', status: 'PERMISSION_DENIED', errors: [{ domain: 'global', reason, message: 'Refused.' }], details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'googleapis.com' }] } } })
    const answered = await call(P.editor, 'GET', `${at()}/series/${connection.id}`)
    back()
    return [answered.status, answered.body.error.details?.reason, answered.body.error.details?.problem]
  }
  expect(await refusedWith(403, 'SERVICE_DISABLED')).toEqual([409, 'connection_failed', 'api_disabled'])
  expect(await refusedWith(403, 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')).toEqual([409, 'connection_failed', 'rights_missing'])
  expect((await refusedWith(429, 'RATE_LIMIT_EXCEEDED'))[0]).toBe(409)
  // an answer that leads elsewhere, cut off or in no form that is known
  for (const fault of [{ kind: 'status', status: 302, headers: { location: 'https://evil.test/' }, body: '' }, { kind: 'cut' }] as const) {
    const back = server.fail({ host: 'www.googleapis.com', times: 100 }, fault as Parameters<typeof server.fail>[1])
    expect([JSON.stringify(fault), (await call(P.editor, 'GET', `${at()}/series/${connection.id}`)).status]).toEqual([JSON.stringify(fault), 409])
    back()
  }
  expect(net.calls.every((c) => !JSON.stringify(c).includes('evil.test'))).toBe(true)
  expect((await mine(P.editor)).places).toMatchObject([{ signIn: 'done' }])
  expect(await inbox(P.editor)).toEqual([])
})
