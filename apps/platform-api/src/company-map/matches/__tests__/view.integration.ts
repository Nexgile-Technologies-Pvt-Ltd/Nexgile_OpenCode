/** ONE-3 (#2443): a match on the page of the map: who sees what, making it now, stopping it, and keeping its pairs. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { MapMatch, MapMatchPairs } from '@nexgile/platform-client'
import { ApiError } from '../../../http/errors.ts'
import { digestOf } from '../resolve.ts'
import type { MatchOf } from '../run.ts'
import * as store from '../store.ts'
import { answerPair, keepMatch, lookView, matchView, pairsView, startMatch, stopMatch, takeAnswerBack, type Viewer } from '../view.ts'
import { NoMatch } from '../why.ts'
import { MATCH_JOB, type MatchEnv, workOnMatch } from '../work.ts'
import { type ListsWorld, listsWorld } from './lists-world.ts'

const ENTRY = 'clients-of-support'
const BY = { ip: null, userAgent: null, requestId: null }
let w: ListsWorld
let env: MatchEnv
/** What the map says. An error: the text is there, and does not fit the map. */
let map: { counts: MatchOf | NoMatch | null; now: MatchOf | NoMatch | null }
let eddie: Viewer
let adam: Viewer

beforeAll(async () => {
  w = await listsWorld({ seed: 31, left: 160, right: 150, both: 100 })
  env = {
    ...w.x.env, matchesOn: () => true,
    entries: {
      find: async (_tx, _reader, entryId, which) => {
        const match = entryId === ENTRY ? map[which] : null
        if (match instanceof NoMatch) throw match
        return match && { title: 'Clients of Support with Customer', match }
      },
    },
  }
  eddie = { reader: w.editor, write: true, approve: false }
  adam = { reader: { orgId: w.x.A, userId: w.x.P.admin.userId, manages: true }, write: true, approve: true }
}, 120_000)
afterAll(() => w?.close(), 60_000)
beforeEach(async () => {
  map = { counts: w.match, now: w.match }
  for (const table of ['company_match_keeps', 'company_match_runs']) await w.x.w.t.admin.unsafe(`delete from ${table}`)
  await w.x.w.t.admin`update jobs set status = 'done', finished_at = now() where kind = ${MATCH_JOB} and status = 'queued'`
  w.x.w.clock.now += 60_000
})

const inOrg = <T>(work: Parameters<typeof env.db.withOrg<T>>[1]): Promise<T> => env.db.withOrg(w.x.A, work, { name: 'test' })
const view = async (viewer = eddie) => MapMatch.parse(await inOrg((tx) => matchView(env, tx, viewer, ENTRY)))
const start = (viewer = eddie) => inOrg((tx) => startMatch(env, tx, viewer, ENTRY, BY))
const stop = (run: string, viewer = eddie) => inOrg((tx) => stopMatch(env, tx, viewer, ENTRY, run))
const keep = (is: boolean, viewer = adam) => inOrg((tx) => keepMatch(env, tx, viewer, ENTRY, is, BY))
const pairs = async (of: { result?: 'same' | 'look'; after?: number } = {}, viewer = eddie) => MapMatchPairs.parse(await inOrg((tx) => pairsView(env, tx, viewer, ENTRY, { result: 'same', after: 0, ...of })))
async function work(): Promise<string[]> {
  const jobs = (await w.x.w.t.admin`update jobs set status = 'done', finished_at = now() where kind = ${MATCH_JOB} and status = 'queued' returning org_id as "orgId", payload`) as Array<{ orgId: string; payload: { runId: string } }>
  return Promise.all(jobs.map(({ orgId, payload }) => workOnMatch(env, orgId, payload.runId, new AbortController().signal)))
}
const refused = async (what: Promise<unknown>) => what.then(() => { throw new Error('It was not refused.') }, (error: unknown) => { expect(error).toBeInstanceOf(ApiError); const { code, message, details } = error as ApiError; return { code, message, details } })
const audited = async () => ((await w.x.w.t.admin`select action, actor_id as who, details from audit_events where org_id = ${w.x.A} and action like 'company_map.match%' order by id`) as Array<{ action: string; who: string | null; details: object }>).map((row) => ({ ...row }))

describe('the match on the page', () => {
  test('from nothing to its numbers, which never name a record', async () => {
    expect(await view()).toEqual({ entryId: ENTRY, borders: { sure: 0.92, look: 0.6 }, counts: true, why: null, runs: [], kept: null, answers: null, may: { run: true, keep: false, decide: false } })
    await start()
    const [waits] = (await view()).runs
    expect(waits).toMatchObject({ state: 'waiting', by: 'person', person: { id: w.editor.userId }, isOfNow: true, numbers: null, why: null })
    // pressed twice at once, and by two people: one match
    await Promise.all([start(), start(adam)])
    expect((await view()).runs).toHaveLength(1)
    expect(await work()).toEqual(['done'])
    const [done] = (await view()).runs
    expect(done).toMatchObject({ id: waits!.id, state: 'done', kind: 'all', nextAt: null, numbers: { lefts: 160, rights: 150 } })
    expect((await audited()).at(-1)).toEqual({ action: 'company_map.match_started', who: w.editor.userId, details: { run: waits!.id } })
    // the borders were changed since
    map.now = { ...w.match, borders: { sure: 0.97, look: 0.6 } }
    expect(await view()).toMatchObject({ borders: { sure: 0.97 }, counts: true, runs: [{ isOfNow: false }] })
  }, 30_000)

  test('a draft can be tried before somebody approves it, and its pairs cannot be kept', async () => {
    map.counts = null
    expect(await view(adam)).toMatchObject({ counts: false, may: { run: true, keep: false } })
    await start()
    expect(await work()).toEqual(['done'])
    expect((await view()).runs).toMatchObject([{ state: 'done', isOfNow: true }])
    expect(await refused(keep(true))).toMatchObject({ code: 'conflict', details: { reason: 'not_approved' } })
  }, 30_000)

  test('whoever reads alone sees the numbers and may press nothing', async () => {
    expect((await view({ ...eddie, write: false })).may).toEqual({ run: false, keep: false, decide: false })
  })

  test('one that nobody has is not there', async () => {
    map = { counts: null, now: null }
    for (const what of [view, start, () => keep(true), () => keep(false), pairs, () => stop(Bun.randomUUIDv7())]) expect((await refused(what())).code).toBe('not_found')
  })

  test('one that does not fit the map says why, and nothing begins', async () => {
    map.now = new NoMatch('closed_field', { list: 'Clients of Support', field: 'phone' })
    expect(await view()).toEqual({ entryId: ENTRY, borders: null, counts: true, why: { reason: 'closed_field', details: { list: 'Clients of Support', field: 'phone' } }, runs: [], kept: null, answers: null, may: { run: false, keep: false, decide: false } })
    expect(await refused(start())).toMatchObject({ code: 'conflict', message: expect.stringContaining('“phone”') as unknown as string, details: { reason: 'no_match', why: 'closed_field' } })
    expect(await work()).toEqual([])
    // the approved one beside it is kept: whoever may can always forget
    map.now = w.match
    await keep(true)
    map.now = new NoMatch('no_field', { list: 'Clients of Support', field: 'phone' })
    expect(await view(adam)).toMatchObject({ why: { reason: 'no_field' }, kept: { paused: null }, may: { run: false, keep: true } })
    await keep(false)
    expect((await view(adam)).kept).toBeNull()
  })

  test('without one of both sources: no number, no name of who keeps it, and nothing to press', async () => {
    const { x, crmDb } = w
    await keep(true)
    await work()
    await x.change(crmDb.id, { audience: { of: 'people', people: [x.P.admin.userId] } })
    try {
      const seen = await view()
      expect(seen).toMatchObject({ runs: [], kept: null, may: { run: false, keep: false }, why: { reason: 'no_source' } })
      expect(seen.why!.details).toEqual({ list: 'Customers of the CRM' })
      for (const what of [start, pairs, () => keep(true, { ...adam, reader: w.editor })]) expect(await refused(what())).toMatchObject({ code: 'conflict', details: { reason: 'no_match', why: 'no_source' } })
      await keep(false, { ...adam, reader: w.editor })
      // another match over sources that are open for them does not tell what an older one found in this one
      map = { counts: null, now: { ...w.match, to: { ...w.match.from, title: 'Clients again' } } }
      expect(await view()).toMatchObject({ runs: [], kept: null, why: null })
      map = { counts: w.match, now: w.match }
      // it is still kept, and whoever may ask both sees it
      expect(await view(adam)).toMatchObject({ kept: { paused: null }, runs: [{ state: 'done' }] })
    } finally {
      await x.change(crmDb.id, { audience: { of: 'everyone', people: [] } })
    }
  }, 30_000)
})

describe('who gets only some rows of a list (ACR-5)', () => {
  test('hears of no number and no pair, and begins nothing: these are about all of them', async () => {
    const { x } = w
    await keep(true)
    await work()
    await w.bindRows(['DE'])
    try {
      const seen = await view()
      expect(seen).toMatchObject({ runs: [], kept: null, may: { run: false, keep: false }, why: { reason: 'some_rows', details: { list: 'Customers of the CRM' } } })
      for (const what of [start, pairs, () => keep(true)]) expect(await refused(what())).toMatchObject({ code: 'conflict', details: { reason: 'no_match', why: 'some_rows' } })
      // also whoever looks after the databases, because the rule holds for them too
      expect(await view(adam)).toMatchObject({ runs: [], kept: null, why: { reason: 'some_rows' } })
      // one of before says nothing either when the map means other lists by now
      map = { counts: null, now: { ...w.match, to: { ...w.match.from, title: 'Clients again' } } }
      for (const who of [eddie, adam]) expect(await view(who)).toMatchObject({ runs: [], kept: null, why: null })
      map = { counts: w.match, now: w.match }
      // a table of which nobody has said it is closed for everybody but who looks after it
      await x.change(w.crmDb.id, { rows: { by: 'column', tables: [] } })
      expect(await view()).toMatchObject({ runs: [], why: { reason: 'some_rows' } })
      expect(await view(adam)).toMatchObject({ runs: [{ state: 'done' }], kept: { paused: null }, why: null })
      // and with the word that everybody sees all of its rows it is as before
      await x.change(w.crmDb.id, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'customers_of_crm', sees: 'all', column: null, is: null, field: null }] } })
      expect(await view()).toMatchObject({ runs: [{ state: 'done' }], kept: { paused: null }, why: null })
    } finally {
      await w.bindRows(null)
    }
  }, 30_000)
})

describe('a draft that names other lists', () => {
  test('opens no pair of the approved match for somebody who may not ask its lists as a whole (ONE-4)', async () => {
    await keep(true)
    await work()
    const { pairs: found } = await pairs({ result: 'look' }, adam)
    const { from, to } = found[0]!
    const never = new AbortController().signal
    const each = () => [
      () => pairs({ result: 'look' }, adam), () => lookView(env, adam, ENTRY, { has: [], later: false }, never),
      () => inOrg((tx) => answerPair(env, tx, adam, ENTRY, { from, to, answer: 'same', instead: null, waits: [] }, BY)), () => inOrg((tx) => takeAnswerBack(env, tx, adam, ENTRY, Bun.randomUUIDv7(), BY)),
    ]
    // whoever wrote the draft could choose two lists that everybody sees
    map = { counts: w.match, now: { ...w.match, to: { ...w.match.from, title: 'Clients again' } } }
    await w.bindRows(['DE'])
    try {
      for (const what of each()) expect(await refused(what())).toMatchObject({ code: 'conflict', details: { reason: 'not_kept' } })
      expect((await w.x.w.t.admin`select count(*)::int as n from company_match_answers`)[0]).toEqual({ n: 0 })
    } finally {
      await w.bindRows(null)
    }
    for (const what of each()) await what()
    await keep(false)
  }, 30_000)
})

describe('stopping', () => {
  test('ends the one that is on its way, and never another one', async () => {
    await start()
    const [first] = (await view()).runs
    await stop(first!.id)
    expect((await view()).runs).toMatchObject([{ state: 'stopped', why: { reason: 'stopped', details: {} } }])
    expect(await work()).toEqual(['nothing'])
    await start()
    await stop(first!.id)
    expect((await view()).runs).toMatchObject([{ state: 'waiting' }, { state: 'stopped' }])
    expect(await work()).toEqual(['done'])
    const [done] = (await view()).runs
    await stop(done!.id)
    expect((await view()).runs[0]).toEqual(done!)
  }, 30_000)

  test('a match that waits for a source is made now when somebody presses', async () => {
    const at = new Date(env.now())
    const waiting = await inOrg(async (tx) => {
      const id = (await store.insertRun(tx, { entryId: ENTRY, match: w.match, gist: digestOf(w.match), why: 'night', personId: w.editor.userId, at }))!
      await store.runWaits(tx, id, { next: new Date(at.getTime() + 600_000), reason: 'away', details: { list: 'Customers of the CRM', source: 'CRM', said: 'It does not answer.' } })
      return id
    })
    expect((await view()).runs).toMatchObject([{ state: 'waiting', by: 'night', why: { reason: 'away' } }])
    await start()
    expect((await view()).runs).toMatchObject([{ state: 'waiting', by: 'person', why: null }, { id: waiting, state: 'stopped' }])
  })
})

describe('keeping the pairs', () => {
  test('finds them at once, page by page with what agrees, and forgets them at once', async () => {
    await keep(true)
    const [begun] = (await view(adam)).runs
    expect(await view(adam)).toMatchObject({ kept: { person: { id: adam.reader.userId }, paused: null, matchedAt: null }, may: { keep: true }, runs: [{ state: 'waiting', person: { id: adam.reader.userId } }] })
    expect((await refused(pairs())).details).toEqual({ reason: 'not_kept' })
    expect(await work()).toEqual(['done'])
    const { numbers } = (await view()).runs[0]!
    const all: MapMatchPairs['pairs'] = []
    for (let after: number | null = 0; after !== null; ) {
      const page: MapMatchPairs = await pairs({ after })
      expect(page.total).toBe(numbers!.same)
      all.push(...page.pairs)
      after = page.next
    }
    expect(all).toHaveLength(numbers!.same)
    expect(new Set(all.map(({ from }) => from[0])).size).toBe(all.length)
    const right = all.filter(({ from, to }) => w.lists.truth.get(from[0]!) === to[0])
    expect(right.length).toBeGreaterThan(all.length * 0.97)
    expect(all.every(({ outcomes, sure }) => sure >= 0.92 && Object.values(outcomes).some((one) => one !== 'none' && one !== 'other'))).toBe(true)
    expect((await pairs({ result: 'look' })).total).toBe(numbers!.look)
    expect(await pairs({ after: 5_000 })).toMatchObject({ pairs: [], next: null, total: numbers!.same })
    // on again changes nothing, also not whose rights they are
    const was = (await view()).kept
    await keep(true, { ...adam, reader: w.editor })
    expect(await view()).toMatchObject({ kept: was!, runs: [{ id: begun!.id }] })
    await keep(false)
    expect((await view()).kept).toBeNull()
    expect((await w.x.w.t.admin`select count(*)::int as n from company_match_pairs`)[0]).toEqual({ n: 0 })
    await keep(false)
    expect((await audited()).slice(-3)).toEqual([
      { action: 'company_map.match_kept', who: adam.reader.userId, details: { from: w.supportDb.id, to: w.crmDb.id } },
      { action: 'company_map.match_started', who: adam.reader.userId, details: { run: begun!.id } },
      { action: 'company_map.match_forgotten', who: adam.reader.userId, details: { person: adam.reader.userId, why: 'person' } },
    ])
  }, 30_000)

  test('waits when its person lost a right, and somebody else goes on', async () => {
    await keep(true)
    await work()
    await inOrg((tx) => store.pauseKeep(tx, ENTRY, 'no_right'))
    expect(await view()).toMatchObject({ kept: { paused: 'no_right', nextAt: null } })
    await keep(true, { ...adam, reader: w.editor })
    expect(await view()).toMatchObject({ kept: { paused: null, person: { id: w.editor.userId } }, runs: [{ state: 'waiting' }, { state: 'done' }] })
    expect(await work()).toEqual(['done'])
    expect((await pairs()).total).toBeGreaterThan(50)
  }, 30_000)

  test('switched on while a worker counts: that one makes room, and the pairs are there after the next one', async () => {
    await start()
    const [counting] = (await view()).runs
    await inOrg((tx) => store.holdRun(tx, counting!.id, 'match:another', new Date(env.now() + 60_000), new Date(env.now())))
    await keep(true)
    expect((await view()).runs).toMatchObject([{ state: 'waiting' }, { id: counting!.id, state: 'stopped' }])
    await work()
    expect((await pairs()).total).toBeGreaterThan(50)
  }, 30_000)
})
