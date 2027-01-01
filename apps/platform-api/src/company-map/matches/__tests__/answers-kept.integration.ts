/** ONE-4 (#2444): how long it stays what people said about pairs of a match, who gets it in an export, and with what it goes. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { MapMatch, MapMatchAnswered, MapMatchAnswers, MapMatchLook } from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { auditMetricsFor } from '../../../audit/sink.ts'
import { type JobContext, JobRegistry } from '../../../jobs/registry.ts'
import { MetricsRegistry } from '../../../observability/metrics.ts'
import { runExport } from '../../../privacy/export-job.ts'
import { privacyMetricsFor } from '../../../privacy/metrics.ts'
import { registerMatchJobs } from '../jobs.ts'
import { registerMatchExportParts } from '../privacy.ts'
import { MATCH_DUE_JOB, MATCH_JOB } from '../work.ts'
import { matchEntry, objectEntry } from './lists-world.ts'
import { type MatchWorld, matchWorld } from './match-world.ts'

const ENTRY = 'clients'
let w: MatchWorld
let admin: Person
const registry = new JobRegistry()
const call = (method: string, rest = '', body?: unknown, who = admin) => w.call(who, method, `/matches/${ENTRY}${rest}`, body)
const match = async (who = admin) => MapMatch.parse(await w.ok(call('GET', '', undefined, who)))
const answers = async (who = admin) => MapMatchAnswers.parse(await w.ok(call('GET', '/answers', undefined, who)))
const run = (kind: string, orgId: string | null, payload: Record<string, unknown>) => registry.get(kind)!.handler(payload as never, {
  jobId: Bun.randomUUIDv7(), kind, orgId, attempt: 1, maxAttempts: 3, log: w.x.w.deps.logger, signal: new AbortController().signal, db: w.x.w.t.db, queue: createJobQueue(w.x.w.t.db), now: () => new Date(w.x.w.clock.now),
} as JobContext)
async function work(): Promise<void> {
  const jobs = (await w.x.w.t.admin`update jobs set status = 'done', finished_at = now() where kind = ${MATCH_JOB} and status = 'queued' returning org_id as "orgId", payload`) as Array<{ orgId: string; payload: Record<string, unknown> }>
  for (const { orgId, payload } of jobs) await run(MATCH_JOB, orgId, payload)
}
/** So many days later the clock of the service comes around. What is there is made older, because nobody stays signed in for so long. */
async function later(days: number): Promise<void> {
  w.x.w.clock.now += 60_000
  const by = `${days} days`
  await w.x.w.t.admin`update company_match_runs set created_at = created_at - ${by}::interval, ended_at = ended_at - ${by}::interval`
  await w.x.w.t.admin`update company_match_answers set answered_at = answered_at - ${by}::interval`
  await w.x.w.t.admin`update company_match_keeps set since = since - ${by}::interval`
  await run(MATCH_DUE_JOB, null, {})
  await work()
}
async function decide(who: Person, decision: string, body: Record<string, unknown> = {}): Promise<void> {
  const { revision } = (await w.ok(w.call(who, 'GET', `/entries/match/${ENTRY}`))) as { revision: number }
  await w.ok(w.call(who, 'POST', `/entries/match/${ENTRY}`, { decision, revision, ...body }))
}
const rows = async () => (await w.x.w.t.admin`select id, answer, person_id from company_match_answers order by id`) as Array<{ id: string; answer: string; person_id: string | null }>

/** The parts of an export, as the person gets them. */
async function exported(orgId: string | null, userId: string): Promise<Record<string, string>> {
  const { auditSink, logger, config, runnerCalls, runners, objects: stored, now } = w.x.w.deps
  const metrics = new MetricsRegistry()
  const id = Bun.randomUUIDv7()
  await w.x.w.t.admin`insert into data_exports (id, kind, org_id, owner_user_id, requested_by, status, created_at) values (${id}, ${orgId ? 'org' : 'personal'}, ${orgId}, ${orgId ? null : userId}, ${userId}, 'queued', now())`
  let zip: Uint8Array | null = null
  const putFromServer = async ({ body }: { body: ReadableStream<Uint8Array> }) => {
    zip = new Uint8Array(await new Response(body).arrayBuffer())
    return { id: Bun.randomUUIDv7(), sizeBytes: zip.byteLength, createdAt: new Date(), expiresAt: null }
  }
  await runExport(
    { db: w.x.w.t.db, config, logger, auditSink, auditMetrics: auditMetricsFor(metrics), now, objects: Object.assign(Object.create(stored) as typeof stored, { putFromServer }), runnerCalls, runners, metrics: privacyMetricsFor(metrics) },
    { export_id: id, ...(!orgId && { user_id: userId }) }, { orgId, attempt: 1, maxAttempts: 3, log: logger, signal: new AbortController().signal },
  )
  return Object.fromEntries(Object.entries(unzipSync(zip!)).map(([name, bytes]) => [name, strFromU8(bytes)]))
}

beforeAll(async () => {
  registerMatchExportParts()
  w = await matchWorld({ seed: 52, left: 400, right: 400, both: 250 })
  registerMatchJobs(registry, () => w.env)
  admin = w.x.P.admin
  await w.write('object', objectEntry('client', 'sales.clients', 'support'))
  await w.write('object', objectEntry('customer', 'sales.customers_of_crm', 'crm'))
  await w.write('match', matchEntry())
  for (const key of ['object/client', 'object/customer', `match/${ENTRY}`]) await w.approve(key)
  await w.ok(call('PUT', '/kept', { keep: true }))
  await work()
  const [one, two] = MapMatchLook.parse(await w.ok(call('POST', '/look', {}))).pairs
  for (const [pair, answer] of [[one!, 'same'], [two!, 'other']] as const) MapMatchAnswered.parse(await w.ok(call('POST', '/answers', { from: pair.from, to: pair.to, answer })))
}, 120_000)
afterAll(() => w?.close(), 60_000)

test('the organisation gets who said what about which match, each person what they said, and nobody the keys of a record', async () => {
  const [ofOrg, mine, ofOther] = [await exported(w.x.A, w.x.P.owner.userId), await exported(null, admin.userId), await exported(null, w.x.P.editor.userId)]
  const of = (table: string) => ofOrg[`tables/${table}.jsonl`]!.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
  expect(of('company_match_answers').map(({ entry_id, answer, was, person_id }) => [entry_id, answer, was, person_id])).toEqual([[ENTRY, 'same', 'look', admin.userId], [ENTRY, 'other', 'look', admin.userId]])
  expect(of('company_match_keeps')[0]).toMatchObject({ lessons: null, taught_at: null, answers_since: 2 })
  const said = (files: Record<string, string>) => (JSON.parse(files['map-matches.json']!) as { said: Array<Record<string, unknown>> }).said
  expect(said(mine).map(({ entry_id, answer, ...rest }) => [entry_id, answer, Object.keys(rest).toSorted()])).toEqual([[ENTRY, 'same', ['answered_at', 'id', 'org_id']], [ENTRY, 'other', ['answered_at', 'id', 'org_id']]])
  expect(said(ofOther)).toEqual([])
  const keys = (await answers()).answers.flatMap(({ from, to }) => [...from, ...to])
  expect(keys).toHaveLength(4)
  for (const files of [ofOrg, mine]) for (const [name, text] of Object.entries(files)) expect([name, keys.filter((key) => text.includes(`"${key}"`))]).toEqual([name, []])
}, 60_000)

test('a match that comes back into the map has its answers again, and 90 days after its last run they are gone', async () => {
  const before = await rows()
  await decide(admin, 'take_out', { note: 'Both have a number now.' })
  await later(0)
  expect((await call('GET', '/answers')).status).toBe(404)
  await later(88)
  expect(await rows()).toEqual(before)
  await decide(w.x.P.editor, 'bring_back')
  await w.approve(`match/${ENTRY}`)
  await w.ok(call('PUT', '/kept', { keep: true }))
  await work()
  expect(await match()).toMatchObject({ answers: { said: 2 }, kept: { paused: null } })
  expect((await answers()).answers).toHaveLength(2)

  await decide(admin, 'take_out', { note: 'Now they do.' })
  await later(0)
  await later(91)
  const left = async () => (await w.x.w.t.admin`select (select count(*)::int from company_match_answers) as answers, (select count(*)::int from company_match_keeps) as keeps, (select count(*)::int from company_match_runs) as runs`)[0]
  expect(await left()).toEqual({ answers: 0, keeps: 0, runs: 0 })
}, 90_000)

test('without the person who said them they still hold, and the next answer teaches what all of them say', async () => {
  const other = w.x.P.owner
  await decide(w.x.P.editor, 'bring_back')
  await w.approve(`match/${ENTRY}`)
  await w.ok(call('PUT', '/kept', { keep: true }))
  await work()
  for (const pair of MapMatchLook.parse(await w.ok(call('POST', '/look', {}))).pairs.slice(0, 3)) await w.ok(call('POST', '/answers', { from: pair.from, to: pair.to, answer: 'other' }))
  await w.x.w.t.admin`delete from users where id = ${admin.userId}`
  expect((await rows()).map(({ answer, person_id }) => [answer, person_id])).toEqual([['other', null], ['other', null], ['other', null]])
  // whose rights the night had is nobody any more, and no pair is kept until somebody else wants that
  expect(await match(other)).toMatchObject({ kept: null, answers: { said: 3 } })
  await w.ok(call('PUT', '/kept', { keep: true }, other))
  await work()
  expect((await match(other)).kept).toMatchObject({ paused: null, person: { id: other.userId } })
  expect((await w.x.w.t.admin`select answers_since as n from company_match_keeps`)[0]).toEqual({ n: 3 })
  expect((await answers(other)).answers.map(({ person }) => person)).toEqual([null, null, null])
  const said = new Set((await answers(other)).answers.map(({ from, to }) => `${from[0]} ${to[0]}`))
  for (const result of ['same', 'look']) {
    const { pairs } = (await w.ok(call('GET', `/pairs?result=${result}`, undefined, other))) as { pairs: Array<{ from: string[]; to: string[] }> }
    expect(pairs.filter(({ from, to }) => said.has(`${from[0]} ${to[0]}`))).toEqual([])
  }
}, 60_000)

test('a source that goes takes what people said about its records with it', async () => {
  const { from } = (await w.x.w.t.admin`select from_connection_id as "from" from company_match_keeps`)[0] as { from: string }
  await w.x.w.t.admin`delete from data_connections where id = ${from}`
  expect(await rows()).toEqual([])
  expect((await w.x.w.t.admin`select count(*)::int as n from company_match_keeps`)[0]).toEqual({ n: 0 })
})
