/**
 * SWI-2 (#2272): what goes wrong with a real account is played with the made-up Teams, Zoom and Google Meet, and with recordings: each step
 * says which of its words it is, and the page has a sentence for it with what to do (`plans.test.ts` holds the words against the strings).
 * The failures of mail, chat threads and folders are played where their made-up systems are (#2274). Run by `bun run test:platform` with
 * TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { MeetingConnectionKind, TryWrong } from '@nexgile/platform-client'
import { A, P, project, w } from '../../../knowledge/__tests__/sync-world.ts'
import { answer, back, bodyFor, call, choose, CLIENT, closeMeetingsWorld, DAY, expectNoWord, fakes, held, later, mine, ok, pass, PLACES, REDIRECT, server, signInAt } from '../../../knowledge/meetings/__tests__/meetings-world.ts'
import { DEFAULT_SPECS_LIMITS, putMember } from '../../store.ts'
import { begin, check, noTries, openTriesWorld } from './tries-world.ts'

setDefaultTimeout(120_000)
beforeAll(() => openTriesWorld('try-failures'), 120_000)
afterAll(closeMeetingsWorld)
beforeEach(noTries)
afterEach(() => expectNoWord(['Weekly', 'refund', 'made-up-meetings-secret', 'another-made-up-secret']))

type Kind = MeetingConnectionKind
const HOSTS: Readonly<Record<Kind, string>> = { teams_meetings: 'graph.microsoft.com', zoom_meetings: 'api.zoom.us', google_meet: 'www.googleapis.com' }
const placeOf = (kind: Kind) => fakes[PLACES[kind]]
let connection = ''

/** Everything up to the meeting is done, as a person does it. */
async function chosen(kind: Kind): Promise<void> {
  await begin(kind)
  connection = ok(await call(P.admin, 'POST', '/knowledge-connections', bodyFor(kind)), 201).connection.id
  expect(await back(P.editor, placeOf(kind).answer(await signInAt(P.editor, connection), P.editor.email))).toBe('ok')
  ok(await choose(P.editor, { kind: 'words', connectionId: connection, words: 'weekly', isPrivate: false, everyoneKnows: true, outsideKnow: false }), 201)
}
const role = (as: 'editor' | 'viewer') =>
  w.t.db.withOrg(A, (tx) => putMember(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId: P.owner.userId, source: 'person' }, project, P.editor.userId, as), { userId: P.owner.userId })
const google = (status: number, reason: string) =>
  ({ kind: 'status', status, body: { error: { code: status, message: 'Refused.', status: 'PERMISSION_DENIED', errors: [{ domain: 'global', reason, message: 'Refused.' }], details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'googleapis.com' }] } } }) as const

/** Teams tells who spoke in the transcript alone: where it names nobody, the person is asked whether people from outside know. */
async function yes(kind: Kind): Promise<void> {
  if (kind !== 'teams_meetings') return
  const [meeting] = (await mine(P.editor)).waiting
  ok(await answer(P.editor, meeting!, { answer: 'take', everyoneKnows: true, outsideKnow: true }))
  await pass(12)
}

interface Failure {
  name: string
  kinds?: readonly Kind[]
  /** What happens after everything before the meeting was done. */
  play(kind: Kind): Promise<unknown>
  step?: string
  wrong: TryWrong
  /** Absent: it is something to do. `waiting`: only time is missing. */
  state?: 'waiting'
}
const KINDS: readonly Kind[] = ['teams_meetings', 'zoom_meetings', 'google_meet']
const FAILURES: readonly Failure[] = [
  { name: 'the place does not answer', wrong: 'unreachable', async play(kind) { server.fail({ host: HOSTS[kind], times: 1000 }, { kind: 'status', status: 503 }); held(placeOf(kind), 'Weekly'); await pass(12) } },
  { name: 'the place answers with a page for people', wrong: 'unreachable', async play(kind) { server.fail({ host: HOSTS[kind], times: 1000 }, { kind: 'status', status: 200, headers: { 'content-type': 'text/html' }, body: '<!doctype html><title>We will be back soon</title>' }); held(placeOf(kind), 'Weekly'); await pass(12) } },
  { name: 'the place takes half a minute for each answer', wrong: 'unreachable', async play(kind) { server.fail({ host: HOSTS[kind], times: 1000 }, { kind: 'slow', ms: 30_000 }); held(placeOf(kind), 'Weekly'); await pass(12) } },
  { name: 'the place asks for more time between two calls', wrong: 'too_many_requests', async play(kind) { server.fail({ host: HOSTS[kind], times: 1000 }, { kind: 'status', status: 429, retryAfter: 1800 }); held(placeOf(kind), 'Weekly'); await pass(12) } },
  { name: 'the sign-in ended over there before a meeting came', wrong: 'sign_in_ended', async play(kind) { placeOf(kind).signIn.signOut(P.editor.email.toLowerCase()); held(placeOf(kind), 'Weekly'); await pass(12) } },
  { name: 'nobody switched the transcript on', kinds: ['teams_meetings', 'google_meet'], wrong: 'no_transcript', async play(kind) { held(placeOf(kind), 'Weekly', { lines: null }); await pass(12); await later(DAY); await pass(12) } },
  { name: 'the transcript is still being written over there', wrong: 'transcript_not_there', state: 'waiting', async play(kind) { held(placeOf(kind), 'Weekly', { isReady: false }); await pass(12) } },
  { name: 'the transcript names nobody', wrong: 'nobody_named', async play(kind) { held(placeOf(kind), 'Weekly', { lines: [{ speaker: null, at: 4, text: 'Who approves a refund over 500 euros?' }] }); await pass(12); await yes(kind) } },
  // SWI-3 (#2273): what the three say of one meeting, or of the account of a person
  { name: 'the transcript is closed to who signed in', kinds: ['teams_meetings', 'google_meet'], wrong: 'transcript_closed', async play(kind) { held(placeOf(kind), 'Weekly', { closedTo: [P.editor.email] }); await pass(12) } },
  { name: 'the transcript gives nothing but errors for a day', wrong: 'transcript_unreadable', async play(kind) { const { stretches } = held(placeOf(kind), 'Weekly'); server.fail({ path: new RegExp(stretches[0]!.id), times: Infinity }, { kind: 'status', status: 500 }); await pass(12); await later(DAY); await pass(12) } },
  { name: 'the account has no calendar, or no recordings in the cloud', wrong: 'account_lacks', async play(kind) { placeOf(kind).without.add(P.editor.email.toLowerCase()); held(placeOf(kind), 'Weekly'); await pass(12) } },
  { name: 'a rule of the company keeps programs out', kinds: ['teams_meetings', 'google_meet'], wrong: 'policy_blocked', async play(kind) { placeOf(kind).keepsOut = true; held(placeOf(kind), 'Weekly'); await pass(12) } },
  { name: 'who chose the meeting may not add files any more', wrong: 'may_not_add', async play(kind) { await role('viewer'); held(placeOf(kind), 'Weekly'); await pass(12) } },
  { name: 'the connection was paused', wrong: 'connection_paused', step: 'connect', async play() { ok(await call(P.admin, 'POST', `/knowledge-connections/${connection}/pause`)) } },
  { name: 'the connection was paused before the meeting', wrong: 'connection_paused', async play(kind) { ok(await call(P.admin, 'POST', `/knowledge-connections/${connection}/pause`)); held(placeOf(kind), 'Weekly'); await pass(12) } },
  { name: 'the secret of the app is another one now', wrong: 'credential_refused', step: 'connect', async play(kind) { placeOf(kind).app({ id: CLIENT.id, secret: 'another-made-up-secret', redirect: REDIRECT }) } },
  { name: 'the app is not there any more', kinds: ['teams_meetings'], wrong: 'app_unknown', step: 'connect', async play(kind) { placeOf(kind).signIn.clients.delete(CLIENT.id) } },
  // Zoom and Google say the same for a wrong number and a wrong secret, and so do our words
  { name: 'the app is not there any more', kinds: ['zoom_meetings', 'google_meet'], wrong: 'credential_refused', step: 'connect', async play(kind) { placeOf(kind).signIn.clients.delete(CLIENT.id) } },
  { name: 'a rule of the company keeps transcripts from programs', kinds: ['teams_meetings'], wrong: 'transcripts_not_allowed', async play() { fakes.teams.rule = 'GraphAccessToTranscriptsDisabled'; held(fakes.teams, 'Weekly'); await pass(12) } },
  { name: 'the interface is not turned on in the project of the app', kinds: ['google_meet'], wrong: 'api_disabled', async play() { server.fail({ host: 'www.googleapis.com', times: 1000 }, google(403, 'SERVICE_DISABLED')); await pass(12) } },
  { name: 'a right is missing', kinds: ['google_meet'], wrong: 'rights_missing', async play() { server.fail({ host: 'www.googleapis.com', times: 1000 }, google(403, 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')); await pass(12) } },
]

test('google_meet: nobody signed in yet, so no sign-in has ended', async () => {
  await begin('google_meet')
  connection = ok(await call(P.admin, 'POST', '/knowledge-connections', bodyFor('google_meet')), 201).connection.id
  for (const step of ['sign_in', 'arrive', 'take_away']) expect(await check('google_meet', step)).toMatchObject({ state: 'waiting', wrong: 'nobody_signed_in' })
})

describe('what goes wrong with an account of the place is said in its own words', () => {
  for (const { name, kinds = KINDS, play, step = 'arrive', wrong, state = 'failed' } of FAILURES) {
    for (const kind of kinds) {
      test(`${kind}: ${name}`, async () => {
        await role('editor')
        await chosen(kind)
        await play(kind)
        const seen = await check(kind, step)
        expect([seen.state, seen.wrong]).toEqual([state, wrong])
        // the try goes on: nothing that was done is lost
        expect(seen.now).toMatchObject({ state: 'trying', trying: { organization: { id: A } } })
      })
    }
  }
})

test('recordings: the models that write them down are not on the machine', async () => {
  await begin('recordings')
  expect(await check('recordings', 'model')).toMatchObject({ state: 'failed', wrong: 'no_speech_model', now: { state: 'trying' } })
  expect(await check('recordings', 'written')).toMatchObject({ state: 'waiting', wrong: 'nothing_uploaded' })
})
