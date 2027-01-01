/** ONE-3 (#2443): a match from the first word to its kept pairs, over the routes of the map, with the store of the map, its rights and the jobs as the service has them. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { CompanyMapDecided, CompanyMapTried, MAP_MATCH_ROUTES, MapMatch, MapMatchPairs } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { type JobContext, JobRegistry } from '../../../jobs/registry.ts'
import { companyMapHandlers } from '../../routes.ts'
import { ITSELF, takeInCowork } from '../../sources/changes.ts'
import { COMPANY_MAP_FLAG, sourcesEnv } from '../../sources/env.ts'
import { matchEnv } from '../env.ts'
import { matchHandlers } from '../handlers.ts'
import { registerMatchJobs } from '../jobs.ts'
import { MATCH_DUE_JOB, MATCH_JOB, type MatchEnv } from '../work.ts'
import { type ListsWorld, listsWorld, matchEntry, objectEntry } from './lists-world.ts'

const ENTRY = 'clients'
let w: ListsWorld
let deps: AppDeps
let env: MatchEnv
const registry = new JobRegistry()

const flag = async (isOn: boolean) => {
  await w.x.w.t.admin`
    insert into feature_flags (key, rules, updated_at, updated_by) values (${COMPANY_MAP_FLAG}, ${{ enabled: isOn, percent: 100 }}::jsonb, now(), 'test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  // a read that is under way began before this change, and the first call only waits for it
  await w.x.w.deps.flags.refresh()
  await w.x.w.deps.flags.refresh()
}
const map = (rest: string) => `/api/v1/orgs/${w.x.A}/company-map${rest}`
const call = (who: Person, method: string, rest: string, body?: unknown) => w.x.api.call(who, method, map(rest), body)
const ok = async (answer: ReturnType<typeof call>, status = 200): Promise<unknown> => {
  const { status: got, text, body } = await answer
  expect([got, text.slice(0, 500)]).toEqual([status, expect.any(String)])
  return body
}
/** What a program of the map keeps to itself is not sent by a person. */
const said = ({ state: _state, ...content }: Record<string, unknown>) => content
const write = async (kind: string, content: Record<string, unknown>) => CompanyMapDecided.parse(await ok(call(w.x.P.editor, 'POST', '/entries', { kind, content: said(content) }), 201)).entry
async function approve(key: string): Promise<CompanyMapDecided['entry']> {
  const now = (await ok(call(w.x.P.admin, 'GET', `/entries/${key}`))) as { digest: string; revision: number }
  return CompanyMapDecided.parse(await ok(call(w.x.P.admin, 'POST', `/entries/${key}`, { decision: 'approve', seen: now.digest, revision: now.revision }))).entry
}
const match = async (who: Person = w.x.P.editor) => MapMatch.parse(await ok(call(who, 'GET', `/matches/${ENTRY}`)))
/** The jobs that wait, as a worker of the service does them. */
async function work(): Promise<number> {
  const jobs = (await w.x.w.t.admin`update jobs set status = 'done', finished_at = now() where kind = ${MATCH_JOB} and status = 'queued' returning org_id as "orgId", payload`) as Array<{ orgId: string; payload: Record<string, unknown> }>
  for (const { orgId, payload } of jobs) await run(MATCH_JOB, orgId, payload)
  return jobs.length
}
const run = (kind: string, orgId: string | null, payload: Record<string, unknown>) => registry.get(kind)!.handler(payload as never, {
  jobId: Bun.randomUUIDv7(), kind, orgId, attempt: 1, maxAttempts: 3, log: w.x.w.deps.logger, signal: new AbortController().signal, db: w.x.w.t.db, queue: createJobQueue(w.x.w.t.db), now: () => new Date(w.x.w.clock.now),
} as JobContext)

beforeAll(async () => {
  w = await listsWorld({ seed: 41, left: 90, right: 80, both: 60 }, (given, data) => {
    deps = given
    env = { ...matchEnv(given), ...data }
    return { ...companyMapHandlers(given), ...matchHandlers(given, env) }
  })
  registerMatchJobs(registry, () => env)
  await flag(true)
  await w.x.w.t.db.withOrg(w.x.A, (tx) => takeInCowork(sourcesEnv(deps), tx, ITSELF), { name: 'test' })
}, 120_000)
afterAll(() => w?.close(), 60_000)
beforeEach(() => { w.x.w.clock.now += 120_000 })

describe('a match of the map, over its routes', () => {
  test('is written by one person, tried, approved by another, made, and its pairs are kept', async () => {
    const { editor, admin } = w.x.P
    // nothing is there yet, and that says nothing about why
    expect((await call(editor, 'GET', `/matches/${ENTRY}`)).status).toBe(404)
    const names = await call(editor, 'POST', '/entries', { kind: 'match', content: said(matchEntry()) })
    expect([names.status, names.body.error.details]).toEqual([400, [{ path: 'body.content', message: 'The map has no object "client".' }]])

    // an object that closes a field: the match cannot be approved, and says which field of which list it is
    const closed = objectEntry('client', 'sales.clients', 'support')
    ;(closed.fields as Record<string, { agents_may?: unknown }>).f_phone!.agents_may = 'never'
    const client = await write('object', closed)
    await write('object', objectEntry('customer', 'sales.customers_of_crm', 'crm'))
    const draft = await write('match', matchEntry())
    expect(draft).toMatchObject({ kind: 'match', risk: 'middle', blocks: expect.arrayContaining(['not_complete']) })
    expect(draft.problems).toEqual([{ path: ['compare', expect.any(String), 'from'], message: '"Client of Support" does not say that lists may be joined by "f_phone". Add "join" to what agents may do with it.' }])
    expect(draft.names.map(({ kind, id, title }) => [kind, id, title])).toEqual([['object', 'client', 'Client of Support'], ['object', 'customer', 'Customer']])
    const refused = await call(editor, 'POST', `/matches/${ENTRY}/runs`, {})
    expect([refused.status, refused.body.error.details.reason, refused.body.error.details.why]).toEqual([409, 'no_match', 'closed_field'])
    await ok(call(editor, 'PUT', '/entries/object/client', { revision: client.revision, content: said(objectEntry('client', 'sales.clients', 'support')) }))
    expect(((await ok(call(admin, 'GET', `/entries/match/${ENTRY}`))) as CompanyMapDecided['entry']).problems).toEqual([])

    // it can be made before anybody approved it, and then no pair is kept
    expect(await match()).toMatchObject({ counts: false, runs: [], kept: null, may: { run: true, keep: false } })
    expect(MapMatch.parse(await ok(call(editor, 'POST', `/matches/${ENTRY}/runs`, {}))).runs[0]).toMatchObject({ state: 'waiting', by: 'person' })
    expect(await work()).toBe(1)
    const [done] = (await match()).runs
    expect(done).toMatchObject({ state: 'done', isOfNow: true, numbers: { lefts: 90, rights: 80 } })
    expect(done!.numbers!.same).toBeGreaterThan(40)
    expect((await call(admin, 'PUT', `/matches/${ENTRY}/kept`, { keep: true })).body.error.details.reason).toBe('not_approved')

    for (const key of ['object/client', 'object/customer', `match/${ENTRY}`]) await approve(key)
    const kept = MapMatch.parse(await ok(call(admin, 'PUT', `/matches/${ENTRY}/kept`, { keep: true })))
    expect(kept).toMatchObject({ counts: true, kept: { person: { id: admin.userId }, paused: null }, may: { run: true, keep: true } })
    expect(await work()).toBe(1)
    const pairs = MapMatchPairs.parse(await ok(call(editor, 'GET', `/matches/${ENTRY}/pairs?result=same`)))
    expect([pairs.total, pairs.pairs.length]).toEqual([done!.numbers!.same, Math.min(50, done!.numbers!.same)])
  }, 90_000)

  test('each right opens what it says, and nothing more', async () => {
    const { editor, admin, viewer } = w.x.P
    // a viewer may not ask a database, so for them there is no match over two of them
    expect((await call(viewer, 'GET', `/matches/${ENTRY}`)).status).toBe(404)
    for (const [method, rest, body] of [['POST', '/runs', {}], ['POST', '/stop', { run: Bun.randomUUIDv7() }], ['PUT', '/kept', { keep: false }]] as const) expect([rest, (await call(viewer, method, `/matches/${ENTRY}${rest}`, body)).status]).toEqual([rest, 403])
    // whoever writes does not say what is kept
    expect((await call(editor, 'PUT', `/matches/${ENTRY}/kept`, { keep: false })).status).toBe(403)
    expect((await match()).kept).not.toBeNull()
    // somebody of another organisation finds no such organisation
    expect((await call(w.x.outsider, 'GET', `/matches/${ENTRY}`)).status).toBe(404)

    // one of its two sources is closed for the editor: the match is not there for them, and its numbers are not either
    const only = async (people: string[] | null) => w.x.change(w.crmDb.id, { audience: people === null ? { of: 'everyone', people: [] } : { of: 'people', people } } as never)
    await only([admin.userId])
    for (const rest of ['', '/pairs']) expect([rest, (await call(editor, 'GET', `/matches/${ENTRY}${rest}`)).status]).toEqual([rest, 404])
    expect((await call(editor, 'POST', `/matches/${ENTRY}/runs`, {})).status).toBe(404)
    await only(null)
    expect((await match()).runs.length).toBeGreaterThan(0)
  }, 60_000)

  test('what is written over an approved one is made only when somebody asks, and the approved one stays in use', async () => {
    const { editor, admin } = w.x.P
    const now = (await ok(call(editor, 'GET', `/entries/match/${ENTRY}`))) as CompanyMapDecided['entry']
    // a share is a text in the map, and a number says so in words
    const number = await call(editor, 'PUT', `/entries/match/${ENTRY}`, { revision: now.revision, content: said(matchEntry({ sure: 0.97 })) })
    expect([number.status, JSON.stringify(number.body)]).toEqual([400, expect.stringContaining('Write it as a text')])
    const wrong = CompanyMapTried.parse(await ok(call(editor, 'POST', '/try', { kind: 'match', id: ENTRY, content: said(matchEntry({ sure: '0.5', look: '0.6' })) })))
    expect(wrong.problems).toEqual([{ path: ['look'], message: '"look" (0.6) has to be less than "sure" (0.5).' }])
    const changed = CompanyMapDecided.parse(await ok(call(editor, 'PUT', `/entries/match/${ENTRY}`, { revision: now.revision, content: said(matchEntry({ sure: '0.97' })) }))).entry
    expect(changed).toMatchObject({ state: 'draft', counts: true })
    const seen = await match()
    expect([seen.borders, seen.counts, seen.runs[0]!.isOfNow]).toEqual([{ sure: 0.97, look: 0.6 }, true, false])
    // the night goes on with what counts
    w.x.w.clock.now = new Date(seen.kept!.nextAt!).getTime() + 1_000
    await run(MATCH_DUE_JOB, null, {})
    expect(await work()).toBe(1)
    expect((await match(admin)).runs[0]).toMatchObject({ by: 'night', state: 'done', isOfNow: false, kind: 'all', news: { gone: 0 } })
  }, 60_000)

  test('with the switch off there is no route and no job, and what was kept is there when it is on again', async () => {
    const before = await match()
    await flag(false)
    for (const { method, path } of Object.values(MAP_MATCH_ROUTES)) {
      const answer = await w.x.api.call(w.x.P.admin, method, path.replace(':orgId', w.x.A).replace(':entryId', ENTRY), method === 'GET' ? undefined : path.endsWith('/stop') ? { run: Bun.randomUUIDv7() } : path.endsWith('/kept') ? { keep: false } : {})
      expect([path, answer.status, answer.body.error.code]).toEqual([path, 403, 'feature_disabled'])
    }
    w.x.w.clock.now = new Date(before.kept!.nextAt!).getTime() + 1_000
    await run(MATCH_DUE_JOB, null, {})
    expect(await work()).toBe(0)
    await flag(true)
    expect((await match()).kept).toEqual(before.kept)
  }, 30_000)

  test('taken out of the map it is there for nobody, and its pairs go', async () => {
    const { admin } = w.x.P
    const now = (await ok(call(admin, 'GET', `/entries/match/${ENTRY}`))) as CompanyMapDecided['entry']
    await ok(call(admin, 'POST', `/entries/match/${ENTRY}`, { decision: 'take_out', revision: now.revision, note: 'Both have a number now.' }))
    expect((await call(admin, 'GET', `/matches/${ENTRY}`)).status).toBe(404)
    await run(MATCH_DUE_JOB, null, {})
    await work()
    expect((await w.x.w.t.admin`select (select count(*)::int from company_match_pairs) as pairs, (select count(*)::int from company_match_keeps where matched_at is not null) as kept`)[0]).toEqual({ pairs: 0, kept: 0 })
  }, 30_000)
})
