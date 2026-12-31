/**
 * What the tests of the meetings that arrive by themselves share (KNW-6, #1945): two organisations, the made-up Teams, Zoom and Google Meet of
 * `test/fakes/fake-meetings.ts` behind the real addresses, and a clock that goes on minute by minute while the queue's jobs run, as they do in
 * the service. The names are live bindings: `openMeetingsWorld` sets them in a file's `beforeAll`.
 */
import { expect } from 'bun:test'
import { type ArrivingMeeting, ArrivingMeetings, type KnowledgeConnection, KnowledgeConnectionResult, type MeetingChoice, type MeetingChoiceBody, type MeetingConnectionKind, SYSTEM_CALLBACK_PATH, SystemSignInResult } from '@nexgile/platform-client'
import { createFakeMeetings, type FakeLine, type FakeMeeting, type FakeMeetingPerson, type FakeMeetingPlace, type FakeMeetings, MEETING_HOSTS, type MeetingPlaceName, MEETINGS_TENANT } from '../../../../test/fakes/fake-meetings.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { addMember, type Answer, BASE, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { PlatformConfig } from '../../../config.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { MemoryRateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../../specs/store.ts'
import { convert } from '../../__tests__/source-readers-world.ts'
import { A, B, clearSources, depsWith, type Job, log, now, openSyncWorld, P, project, runJob, w } from '../../__tests__/sync-world.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../../config.ts'
import type { ConnectionDeps } from '../../connections/service.ts'
import { ConnectorRegistry } from '../../connectors/connector.ts'
import { createRemoveGoneHandler } from '../../removal/gone.ts'
import { REMOVE_GONE_JOB } from '../../removal/queue.ts'
import { startDueSyncs } from '../../sync.ts'
import { MEETINGS_LOOK_JOB, SYNC_COPY_JOB, SYNC_LIST_JOB } from '../../queue.ts'
import { lookFor, lookForDue, type LookDeps, type Looked } from '../look.ts'
import { MeetingsConnector } from '../reader.ts'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
export const PLACES: Readonly<Record<MeetingConnectionKind, MeetingPlaceName>> = { teams_meetings: 'teams', zoom_meetings: 'zoom', google_meet: 'meet' }
export const KINDS = Object.keys(PLACES) as MeetingConnectionKind[]
export const CLIENT = { id: 'made-up-client', secret: 'made-up-meetings-secret' }

export let fakes: FakeMeetings
export let server: SourceServer
export let net: FakeNetwork
export let app: WorldApp
/** The same, with the switch off. */
export let off: WorldApp
export let mia: Person
/** A project of the first organisation that `mia` does not see, and one of the other organisation. */
export let shop = ''
export let elsewhere = ''
export let connections: ConnectionDeps
export let look: LookDeps
/** What an agent was asked to read and when, and what it answers. */
export const readings: Array<{ fileId: string; userId: string; at: number }> = []
export const agent: { answers: 'started' | 'refused' | 'later' } = { answers: 'started' }
const services: FlagService[] = []
let n = 0

export const REDIRECT = `${BASE}${SYSTEM_CALLBACK_PATH}`
export const personOf = (who: Person, name: string): FakeMeetingPerson => ({ name, address: who.email })
/** The people of the organisation, as the places know them. */
export const T = {} as Record<'owner' | 'editor' | 'mia' | 'viewer', FakeMeetingPerson>
export const CARLA: FakeMeetingPerson = { name: 'Carla Customer', address: 'carla@customer.test' }

async function flagsWith(on: boolean): Promise<FlagService> {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.arriving_meetings', { enabled: on, percent: 100 }]])), logger: log.logger })
  await flags.start()
  services.push(flags)
  return flags
}

/** `flags`: the switches of the database in place of one that is on for all; `config`: other settings, once the people are there. */
export interface MeetingsWorldOptions {
  flags?(): FlagService
  config?(): Partial<PlatformConfig>
}

export async function openMeetingsWorld(slug: string, options: MeetingsWorldOptions = {}): Promise<void> {
  await openSyncWorld(slug)
  fakes = createFakeMeetings({ now: () => w.clock.now })
  server = await serveSources([{ answersFor: (h, p) => fakes.answersFor(h, p), handle: (r) => fakes.handle(r), failure: (s, r) => fakes.failure(s, r) }], { now: () => w.clock.now })
  net = createFakeNetwork()
  for (const host of MEETING_HOSTS) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  const own = options.flags?.()
  await own?.start()
  if (own) services.push(own)
  const [on, without] = [own ?? (await flagsWith(true)), await flagsWith(false)]
  const of = (flags: FlagService): ConnectionDeps => ({ ...w.deps.knowledgeConnections, logger: log.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch, timeoutMs: 2000 }, meetings: (orgId, kind) => (kind ? flags.isPlaceOn('specs.arriving_meetings', kind, { orgId }) : flags.isEnabled('specs.arriving_meetings', { orgId })) })
  connections = of(on)
  const appOf = (flags: FlagService) => w.app({ config: options.config?.(), deps: { flags, knowledgeConnections: of(flags), logger: log.logger, rateLimitStore: new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 }) } })
  app = appOf(on)
  off = appOf(without)
  mia = await w.signIn(`${slug}-mia-${crypto.randomUUID().slice(0, 8)}@a.test`)
  await addMember(w, A, mia, 'editor')
  const sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const make = (orgId: string, person: Person, name: string, key: string) =>
    w.t.db.withOrg(orgId, async (tx) => (await createProject(tx, sctx, { userId: person.userId, source: 'person' }, { name, key, description: '', visibility: 'private' })).id, { userId: person.userId })
  await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, project, mia.userId, 'editor'), { userId: P.owner.userId })
  shop = await make(A, P.owner, 'Shop', 'SHOP')
  await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, shop, P.editor.userId, 'editor'), { userId: P.owner.userId })
  elsewhere = await make(B, P.outsider, 'Elsewhere', 'ELSE')
  Object.assign(T, { owner: personOf(P.owner, 'Olivia Owner'), editor: personOf(P.editor, 'Eddie Editor'), mia: personOf(mia, 'Mia Member'), viewer: personOf(P.viewer, 'Victor Viewer') })
  look = {
    db: w.t.db,
    connections,
    objects: w.deps.objects,
    knowledge: { audit: w.deps.auditSink, config: DEFAULT_KNOWLEDGE_CONFIG },
    notifier: w.deps.notifier,
    async haveRead({ fileId, userId }) {
      if (agent.answers !== 'later') readings.push({ fileId, userId, at: w.clock.now })
      return agent.answers
    },
  }
}

export async function closeMeetingsWorld(): Promise<void> {
  for (const s of services) s.stop()
  await server?.stop()
  await w?.close()
}

/** People stay signed in here, however long the time that a test lets go by. */
export const stayHere = () => w.t.admin`update user_sessions set idle_expires_at = ${new Date(w.clock.now + 30 * DAY)}, absolute_expires_at = ${new Date(w.clock.now + 60 * DAY)}, last_seen_at = ${now()}`

/** Nothing is connected and nothing is there; the clock goes on by a day, so that the limits of an hour and a day begin again. */
export async function nothingThere(): Promise<void> {
  w.clock.now += DAY
  await stayHere()
  await clearSources()
  // the folders are of the people and stay when a source goes: without this, one test finds those of another
  await w.t.admin`delete from knowledge_folders where org_id in (${A}, ${B})`
  for (const table of ['meeting_arrivals', 'meeting_choices', 'knowledge_never_copied', 'knowledge_connections', 'notifications']) await w.t.admin`delete from ${w.t.admin(table)} where org_id in (${A}, ${B})`
  await w.t.admin`update jobs set status = 'done' where status = 'queued' and org_id in (${A}, ${B})`
  fakes = createFakeMeetings({ now: () => w.clock.now })
  for (const place of Object.values(PLACES)) fakes[place].app({ ...CLIENT, redirect: REDIRECT, mayAlone: [] })
  server.clearFaults()
  server.forget()
  readings.length = 0
  agent.answers = 'started'
}

// ── over HTTP ────────────────────────────────────────────────────────────────

export const call = (who: Person | null, method: string, path: string, body?: unknown, { on = app, orgId = A }: { on?: WorldApp; orgId?: string } = {}): Promise<Answer> => on.call(who, method, `/api/v1/orgs/${orgId}${path}`, body)
export const at = (projectId = project) => `/spec-projects/${projectId}/arriving-meetings`
export const ok = (a: Answer, status = 200): any => {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text} ${a.status === 500 ? app.lines.slice(-2).join('\n') : ''}`)
  return a.body
}
/** The status, the code and why. */
export const refusal = (a: Answer) => {
  const { code, details } = a.body.error ?? {}
  return [a.status, code, (Array.isArray(details) ? details[0]?.reason ?? details[0]?.path : details?.reason) ?? null]
}
export const bodyFor = (kind: MeetingConnectionKind, over: object = {}) => ({ kind, name: `Meetings ${++n}`, ...(kind === 'teams_meetings' ? { tenant: MEETINGS_TENANT } : {}), credential: { people: { clientId: CLIENT.id, clientSecret: CLIENT.secret } }, ...over })
export async function connect(kind: MeetingConnectionKind, over: object = {}, orgId = A): Promise<KnowledgeConnection> {
  return KnowledgeConnectionResult.parse(ok(await call(orgId === A ? P.admin : P.outsider, 'POST', '/knowledge-connections', bodyFor(kind, over), { orgId }), 201)).connection
}

export const signInAt = async (who: Person, connectionId: string, orgId = A): Promise<string> => SystemSignInResult.parse(ok(await call(who, 'POST', `/meeting-accounts/${connectionId}/sign-in`, undefined, { orgId }))).url
/** The browser goes back to where the place sent it; how that ended. */
export async function back(who: Person | null, address: string): Promise<string | null> {
  const res = await app.fetch(address, { redirect: 'manual', ...(who ? { headers: { cookie: who.cookie } } : {}) })
  return new URL(res.headers.get('location') ?? '', BASE).searchParams.get('result')
}
export async function signedIn(who: Person, { id, kind }: Pick<KnowledgeConnection, 'id' | 'kind'>, options: { as?: string | null; withholds?: string[]; orgId?: string } = {}): Promise<string | null> {
  const place = fakes[PLACES[kind as MeetingConnectionKind]]
  return back(who, place.answer(await signInAt(who, id, options.orgId), options.as === undefined ? who.email : options.as, options))
}

export const mine = async (who: Person, projectId = project, orgId = A): Promise<ArrivingMeetings> => ArrivingMeetings.parse(ok(await call(who, 'GET', at(projectId), undefined, { orgId })))
export const choose = (who: Person, body: MeetingChoiceBody, projectId = project) => call(who, 'POST', `${at(projectId)}/choices`, body)
/** A choice of the series with this name, as the person finds it there. */
export async function chooseSeries(who: Person, connectionId: string, name: string, over: Partial<{ isPrivate: boolean; outsideKnow: boolean }> = {}, projectId = project): Promise<MeetingChoice> {
  const { series } = ok(await call(who, 'GET', `${at(projectId)}/series/${connectionId}`)) as { series: Array<{ key: string; name: string }> }
  const found = series.find((s) => s.name === name)
  if (!found) throw new Error(`There is no series ${name} among ${series.map((s) => s.name).join(', ')}`)
  return ok(await choose(who, { kind: 'series', connectionId, series: found.key, isPrivate: false, everyoneKnows: true, outsideKnow: false, ...over }, projectId), 201)
}
export const answer = (who: Person, meeting: Pick<ArrivingMeeting, 'id'>, body: object, projectId = project) => call(who, 'POST', `${at(projectId)}/meetings/${meeting.id}`, body)

// ── as time goes on ──────────────────────────────────────────────────────────

const syncDeps = () => {
  const registry = new ConnectorRegistry()
  for (const kind of KINDS) registry.register(new MeetingsConnector(kind, connections))
  return depsWith([], { connectors: registry })
}

const JOBS = { looks: [MEETINGS_LOOK_JOB], files: [SYNC_LIST_JOB, SYNC_COPY_JOB, REMOVE_GONE_JOB] }
/**
 * Runs the queued jobs of meetings and their files that are due, and what they queue; `only` one of the two, the others wait. The looks, as they
 * ended. `isAgain`: a job that fails runs once more a while later, as the queue does it; without it the test ends there.
 */
export async function runDue(only?: keyof typeof JOBS, { isAgain = false }: { isAgain?: boolean } = {}): Promise<Looked[]> {
  const looks: Looked[] = []
  const kinds = only ? JOBS[only] : [...JOBS.looks, ...JOBS.files]
  for (let i = 0; i < 400; i++) {
    const [job] = (await w.t.admin`
      select id, org_id, kind, payload, run_at, attempts from jobs where kind in ${w.t.admin(kinds)} and status = 'queued' and org_id in (${A}, ${B}) and run_at <= ${now()}
      order by run_at, created_at limit 1`) as Array<Job & { payload: any }>
    if (!job) {
      await convert()
      return looks
    }
    if (job.kind === MEETINGS_LOOK_JOB) {
      looks.push(await lookFor(look, { orgId: job.org_id, ...(job.payload as unknown as { connectionId: string; userId: string }) }, new AbortController().signal))
      await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
    } else if (job.kind === REMOVE_GONE_JOB) {
      await createRemoveGoneHandler({ audit: w.deps.auditSink })(job.payload, { orgId: job.org_id, db: w.t.db, log: log.logger, now, signal: new AbortController().signal })
      await w.t.admin`update jobs set status = 'done' where id = ${job.id}`
    } else {
      const out = await runJob(job, { deps: syncDeps() })
      if (out instanceof Error && !isAgain) throw out
      if (out instanceof Error) await w.t.admin`update jobs set run_at = ${new Date(w.clock.now + Math.min(2 ** (job.attempts + 1) * 10_000, HOUR))} where id = ${job.id}`
    }
  }
  throw new Error('the jobs do not end')
}
/** Queues the reading of each source whose time it is. */
export const syncDue = () => startDueSyncs(syncDeps(), { db: w.t.db, now, log: log.logger })
/** Time goes on, one minute after the other, with what happens in each. */
export async function pass(minutes: number, only?: keyof typeof JOBS): Promise<Looked[]> {
  const looks: Looked[] = []
  for (let i = 0; i < minutes; i++) {
    w.clock.now += MINUTE
    if (only !== 'files') await lookForDue(look)
    if (only !== 'looks') await syncDue()
    looks.push(...(await runDue(only)))
  }
  return looks
}
/** A long time in which nothing is looked at, then the next minute. */
export async function later(ms: number): Promise<Looked[]> {
  w.clock.now += ms - MINUTE
  await stayHere()
  return pass(1)
}

export interface Came {
  name: string
  folder: string
  status: string
  text: string
  kind: string
  external_id: string
  id: string
}
/** The files that came, in their folders; those of a person's own area too. */
export const came = async (projectId = project): Promise<Came[]> =>
  (await w.t.admin`
    with recursive f as (select id, name, parent_id, name as path from knowledge_folders where parent_id is null union all select c.id, c.name, c.parent_id, f.path || '/' || c.name from knowledge_folders c join f on f.id = c.parent_id)
    select k.id, k.name, coalesce(f.path, '') as folder, k.status, s.kind, k.external_id,
      coalesce((select string_agg(ch.heading_text || E'\n' || ch.text, E'\n' order by ch.ordinal) from knowledge_chunks ch where ch.file_id = k.id and ch.version = k.current_version), '') as text
    from knowledge_files k join knowledge_sources s on s.id = k.source_id left join f on f.id = k.folder_id
    where k.project_id = ${projectId} and k.status <> 'deleted' order by folder, k.name`) as Came[]
/** Without the day and the ending. */
export const namesCame = async (projectId = project) => (await came(projectId)).map((f) => `${f.folder}/${f.name.replace(/(, \d{4}-\d\d-\d\d)?\.vtt$/, '')}`)

export const inbox = async (who: Person) => (await w.t.admin`select type, payload from notifications where org_id = ${A} and user_id = ${who.userId} order by created_at, id`) as Array<{ type: string; payload: Record<string, unknown> }>

export const SAID: readonly FakeLine[] = [
  { speaker: 'Eddie Editor', at: 4, text: 'Who approves a refund over 500 euros?' },
  { speaker: 'Mia Member', at: 21, text: 'Up to 1,000 the team decides. We agreed on that.' },
]
/** A meeting that has ended, with what was said in it. */
export function held(place: FakeMeetingPlace, name: string, over: Partial<Parameters<FakeMeetingPlace['meet']>[0]> & { endedMinutesAgo?: number; lines?: readonly FakeLine[] | null; isReady?: boolean } = {}): FakeMeeting {
  const { endedMinutesAgo = 0, lines = SAID, isReady, ...rest } = over
  const minutes = rest.minutes ?? 30
  const meeting = place.meet({ name, by: T.editor, with: [T.mia], at: new Date(w.clock.now - (endedMinutesAgo + minutes) * MINUTE), ...rest, minutes })
  if (lines) place.write(meeting, lines, { isReady })
  return meeting
}
export const expectNoWord = (words: readonly string[]) => {
  const lines = log.lines.join('\n')
  for (const word of words) expect([word, lines.includes(word)]).toEqual([word, false])
}
