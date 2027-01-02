/** ONE-3 (#2443): a match from the first word to its kept pairs, over the routes of the map, with the store of the map, its rights and the jobs as the service has them. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createJobQueue } from '@nexgile/db'
import { CompanyMapDecided, CompanyMapTried, MAP_MATCH_ROUTES, MapMatch, MapMatchPairs } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { type JobContext, JobRegistry } from '../../../jobs/registry.ts'
import { registerMatchJobs } from '../jobs.ts'
import { MATCH_DUE_JOB, MATCH_JOB } from '../work.ts'
import { matchEntry, objectEntry } from './lists-world.ts'
import { type MatchWorld, matchWorld, said } from './match-world.ts'

const ENTRY = 'clients'
let w: MatchWorld
const registry = new JobRegistry()
const call: MatchWorld['call'] = (...given) => w.call(...given)
const ok: MatchWorld['ok'] = (...given) => w.ok(...given)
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
  w = await matchWorld({ seed: 41, left: 90, right: 80, both: 60 })
  registerMatchJobs(registry, () => w.env)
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
    const client = await w.write('object', closed)
    await w.write('object', objectEntry('customer', 'sales.customers_of_crm', 'crm'))
    const draft = await w.write('match', matchEntry())
    expect(draft).toMatchObject({ kind: 'match', risk: 'middle', blocks: expect.arrayContaining(['not_complete']) })
    expect(draft.problems).toEqual([{ path: ['compare', expect.any(String), 'from'], message: '"Client of Support" does not say that lists may be joined by "f_phone". Add "join" to what agents may do with it.' }])
    // the form of a new one says it too, before anybody is responsible for it
    const { owner: _owner, source: _source, ...form } = said(matchEntry()) as Record<string, unknown>
    const tried = (await ok(call(editor, 'POST', '/try', { kind: 'match', content: form }))) as { problems: typeof draft.problems }
    expect(tried.problems.filter(({ path: [first] }) => first !== 'owner' && first !== 'source')).toEqual(draft.problems)
    // the list and its filter name the sources of both lists
    expect(draft.sources).toEqual(['database support', 'database crm'])
    expect(draft.names.map(({ kind, id, title }) => [kind, id, title])).toEqual([['object', 'client', 'Client of Support'], ['object', 'customer', 'Customer']])
    // one that somebody has only begun to write is shown, and says why nobody can make it
    const begun = await w.write('match', matchEntry({ id: 'begun', compare: [{ as: 'city', from: ['f_town'], to: ['f_town'] }] }))
    const why = { reason: 'not_complete', details: { entry: 'Clients of Support with Customer' } }
    expect(await ok(call(editor, 'GET', '/matches/begun'))).toMatchObject({ counts: false, borders: null, runs: [], why, may: { run: false, keep: false } })
    const early = await call(editor, 'POST', '/matches/begun/runs', {})
    expect([early.status, early.body.error.details.reason, early.body.error.details.why]).toEqual([409, 'no_match', 'not_complete'])
    await ok(call(admin, 'POST', '/entries/match/begun', { decision: 'reject', means: 'out', revision: begun.revision, note: 'Made up for a test' }))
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

    for (const key of ['object/client', 'object/customer', `match/${ENTRY}`]) await w.approve(key)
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
    await w.flag(false)
    for (const { method, path } of Object.values(MAP_MATCH_ROUTES)) {
      const answer = await w.x.api.call(w.x.P.admin, method, path.replace(':orgId', w.x.A).replace(':entryId', ENTRY).replace(':answerId', Bun.randomUUIDv7()),
        method === 'GET' ? undefined : path.endsWith('/stop') ? { run: Bun.randomUUIDv7() } : path.endsWith('/kept') ? { keep: false } : path.endsWith('/answers') ? { from: ['1'], to: ['1'], answer: 'same' } : {})
      expect([path, answer.status, answer.body.error.code]).toEqual([path, 403, 'feature_disabled'])
    }
    w.x.w.clock.now = new Date(before.kept!.nextAt!).getTime() + 1_000
    await run(MATCH_DUE_JOB, null, {})
    expect(await work()).toBe(0)
    await w.flag(true)
    expect((await match()).kept).toEqual(before.kept)
  }, 30_000)

  test('taken out of the map it is there for nobody, and its pairs go without waiting for the night', async () => {
    const { admin } = w.x.P
    const kept = async () => (await w.x.w.t.admin`select (select count(*)::int from company_match_pairs) as pairs, (select count(*)::int from company_match_keeps where matched_at is not null) as kept, (select min(next_at) from company_match_keeps) as next`)[0] as { pairs: number; kept: number; next: Date | null }
    // it is noon, whenever this test runs: this night is over, and the next one is far away
    const day = 24 * 3_600_000
    w.x.w.clock.now += day - ((w.x.w.clock.now + day / 2) % day)
    await run(MATCH_DUE_JOB, null, {})
    await work()
    const before = await kept()
    expect([before.pairs > 0, before.kept, before.next!.getTime() > w.x.w.clock.now + 3_600_000]).toEqual([true, 1, true])
    await run(MATCH_DUE_JOB, null, {})
    expect(await work()).toBe(0)
    const now = (await ok(call(admin, 'GET', `/entries/match/${ENTRY}`))) as CompanyMapDecided['entry']
    await ok(call(admin, 'POST', `/entries/match/${ENTRY}`, { decision: 'take_out', revision: now.revision, note: 'Both have a number now.' }))
    expect((await call(admin, 'GET', `/matches/${ENTRY}`)).status).toBe(404)
    await run(MATCH_DUE_JOB, null, {})
    expect(await work()).toBe(1)
    expect(await kept()).toEqual({ pairs: 0, kept: 0, next: null })
    // and nobody begins with it again a minute later
    await run(MATCH_DUE_JOB, null, {})
    expect(await work()).toBe(0)
  }, 30_000)
})
