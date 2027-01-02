/**
 * SRC-5.2 (#905) against PostgreSQL: what the sync does when a source is slow, forgets our marker or loses files, and
 * whom it tells (the engine itself: knowledge-sync.integration.ts).
 *
 * - **Waiting**: a source that asks for time (429 or 503) gets no request before it, not from this run, not from a new one,
 *   while other sources go on. Without a time the waits grow. Waiting uses no attempt of a job; 8 hours of waits alone end
 *   the run.
 * - **An expired marker** (410): one new full listing, no unchanged file is read, and nothing is withdrawn before it ended.
 * - **A mass withdrawal**: the run stops and asks; an Admin confirms or keeps the files, for the files they saw. Files that are
 *   gone later join the question, files that are back leave it.
 * - **What was not copied**: listed with its reason, page by page, and tried again together.
 * - **Told once**: the third failed run in a row, to the organisation's Owners and Admins; the question to who may answer it.
 * - **At the same moment as a person**: a run that fails, waits, starts over or ends while somebody pauses its connection or changes how its
 *   files are read. Neither ends the other.
 * - **Late**: how far the worst source is behind, without the ones that are paused, switched off or making progress.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DbDeadlockError, type OrgTx } from '@nexgile/db'
import { KnowledgeSourceResult, type KnowledgeSource } from '@nexgile/platform-client'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { createHttpMetrics } from '../../observability/metrics.ts'
import { ConnectorError } from '../connectors/connector.ts'
import { beginSyncing, startDueSyncs, stopOpenRuns, SYNC_LOST_AFTER_MS, type SyncDeps, type SyncMetrics } from '../sync.ts'
import { latestSource, startSyncLateGauge } from '../sync-health.ts'
import { MemoryConnector } from './memory-connector.ts'
import { A, B, clearSources, connected, converted, depsWith, drain, files, items, lastRun, log, MANY, nextJob, now, openSyncWorld, originals, P, project, runJob, start, sync, w } from './sync-world.ts'

setDefaultTimeout(60_000)

beforeAll(() => openSyncWorld('kwait'), 120_000)
afterAll(async () => {
  await w?.close()
})
beforeEach(async () => {
  await clearSources()
  await w.t.admin`delete from notifications where org_id in (${A}, ${B})`
})

const SECOND = 1000
const HOUR = 3_600_000
const throttled = (retryAfter: string | null = null) => new ConnectorError('throttled', { retryAfter })
const path = (id: string, orgId = A) => `/api/v1/orgs/${orgId}/knowledge-sources/${id}`
const why = (r: { status: number; body: { error?: { code?: string; details?: { reason?: string } } } }) => [r.status, r.body.error?.code, r.body.error?.details?.reason]

function measured(): { metrics: SyncMetrics; values: () => Record<string, number> } {
  const m = createHttpMetrics()
  const metrics = { items: m.knowledgeSyncItems, bytes: m.knowledgeSyncBytes, waits: m.knowledgeSyncWaits, runs: m.knowledgeSyncRuns }
  const values = () => Object.fromEntries([...m.registry.render().matchAll(/^(knowledge_sync_[a-z_]+(?:\{[^}]*\})?) (\d+)$/gm)].map((x) => [x[1]!, Number(x[2])]))
  return { metrics, values }
}

const shown = async (id: string, orgId = A): Promise<KnowledgeSource> => {
  const [row] = (await w.t.admin`select project_id from knowledge_sources where id = ${id}`) as Array<{ project_id: string | null }>
  const list = await w.call(P.owner, 'GET', row!.project_id ? `/api/v1/orgs/${orgId}/spec-projects/${row!.project_id}/knowledge-sources` : `/api/v1/orgs/${orgId}/knowledge-sources`)
  return (list.body as unknown as { sources: KnowledgeSource[] }).sources.find((s) => s.id === id)!
}

const told = async (type: string) =>
  ((await w.t.admin`select n.user_id, n.payload from notifications n where n.org_id = ${A} and n.type = ${type} order by n.user_id`) as Array<{ user_id: string; payload: Record<string, unknown> }>)
const names = (rows: Array<{ user_id: string }>) => rows.map((r) => (Object.keys(P) as Array<keyof typeof P>).find((k) => P[k].userId === r.user_id) ?? 'someone else').sort()

describe('a source that asks for time', () => {
  test('after a 429 with Retry-After: 120 it gets no request for 120 seconds, other sources go on, and no attempt is used', async () => {
    const slow = new MemoryConnector('slow').put(...originals(30))
    const other = new MemoryConnector('other').put(...originals(10, (i) => ({ name: `Other ${i}.md` })))
    const m = measured()
    const o = { deps: depsWith([slow, other], { metrics: m.metrics }), options: MANY }
    const id = await connected({ kind: 'slow' })
    const otherId = await connected({ kind: 'other' })
    let refused = 0
    slow.onRead = () => {
      if (refused === 0 && slow.reads.length === 13) {
        refused++
        throw throttled('120')
      }
    }
    await start(id)
    await runJob((await nextJob(id))!, o)
    const asked = now().getTime()
    const copying = (await nextJob(id))!
    expect(await runJob(copying, o)).toBe('waiting')
    // the reads that were on their way ended; none began after the answer
    expect(refused).toBe(1)
    expect(slow.reads.length).toBeLessThanOrEqual(16)
    const reads = slow.reads.length
    const [done] = (await w.t.admin`select status, attempts from jobs where id = ${copying.id}`) as Array<{ status: string; attempts: number }>
    expect(done).toEqual({ status: 'done', attempts: 1 })
    const waiting = (await nextJob(id))!
    expect([waiting.run_at.getTime() - asked, waiting.attempts]).toEqual([120_000, 0])
    expect((await shown(id)).sync).toMatchObject({ waitUntil: new Date(asked + 120_000).toISOString(), run: { state: 'copying', finishedAt: null } })

    w.clock.now = asked + 60_000
    expect((await sync(otherId, o)).run).toMatchObject({ state: 'done', added: 10 })
    // a job that comes early asks nothing and waits for the same time
    w.clock.now = asked + 119_999
    slow.forget()
    const opened = slow.opened
    expect(await runJob(waiting, o)).toBe('waiting')
    expect((await nextJob(id))!.run_at.getTime() - asked).toBe(120_000)
    expect([slow.calls.length, slow.opened - opened]).toEqual([0, 0])

    await drain(id, o)
    expect(await lastRun(id)).toMatchObject({ state: 'done', added: 30, failed: 0 })
    // the refused original once more, and no other twice
    expect([reads - 1 + slow.reads.length, new Set((await files(id)).map((f) => f.external_id)).size, (await files(id)).every((f) => f.versions === 1)]).toEqual([30, 30, true])
    expect((await shown(id)).sync!.waitUntil).toBeNull()
    expect(m.values()).toMatchObject({ 'knowledge_sync_waits_total{time="asked"}': 1, 'knowledge_sync_items_total{result="added"}': 40, 'knowledge_sync_runs_total{state="done"}': 2 })
  })

  test('the latest of several answers counts, and what was copied before them is kept', async () => {
    const m = new MemoryConnector().put(...originals(8))
    const id = await connected()
    const o = { deps: depsWith([m]), options: MANY }
    // the first two come; the next two are asked for before either is refused
    m.onRead = async (item) => {
      const n = Number(item.externalId.slice(-1))
      if (n < 2) return
      while (m.reading < 2 || (await files(id)).length < 2) await Bun.sleep(5)
      await Bun.sleep(20)
      throw throttled(n === 2 ? '300' : '30')
    }
    await start(id)
    await runJob((await nextJob(id))!, o)
    const asked = now().getTime()
    expect(await runJob((await nextJob(id))!, o)).toBe('waiting')
    expect((await nextJob(id))!.run_at.getTime() - asked).toBe(300_000)
    expect((await files(id)).map((f) => f.external_id)).toEqual(['doc-0000', 'doc-0001'])
    expect((await items(id)).every((i) => i.attempts === 0)).toBe(true)
  })

  test('without a time the waits grow from 30 seconds to 1 hour, start again after an answer, and a date is obeyed', async () => {
    const m = new MemoryConnector().put(...originals(4))
    m.pageSize = 2
    const metrics = measured()
    const id = await connected()
    const o = { deps: depsWith([m], { metrics: metrics.metrics }) }
    let left = 7
    m.onPage = () => {
      if (left-- > 0) throw throttled()
    }
    await start(id)
    const waits: number[] = []
    const step = async () => {
      const job = (await nextJob(id))!
      w.clock.now = Math.max(w.clock.now, job.run_at.getTime())
      const before = w.clock.now
      const came = await runJob(job, o)
      waits.push(((await nextJob(id))?.run_at.getTime() ?? before) - before)
      return came
    }
    for (let i = 0; i < 7; i++) expect(await step()).toBe('waiting')
    expect(waits.map((ms) => ms / SECOND)).toEqual([30, 60, 120, 240, 480, 960, 1920])
    expect(await step()).toBe('went_on')
    left = 1
    waits.length = 0
    expect(await step()).toBe('waiting')
    expect(waits).toEqual([30_000])
    m.onPage = () => {
      m.onPage = null
      throw throttled(new Date(w.clock.now + 90_000 - (w.clock.now % 1000)).toUTCString())
    }
    waits.length = 0
    expect(await step()).toBe('waiting')
    expect(waits[0]!).toBeGreaterThan(88_000)
    expect(waits[0]!).toBeLessThanOrEqual(90_000)
    await drain(id, o)
    expect(await lastRun(id)).toMatchObject({ state: 'done', added: 4 })
    expect(metrics.values()).toMatchObject({ 'knowledge_sync_waits_total{time="growing"}': 8, 'knowledge_sync_waits_total{time="asked"}': 1 })
  })

  test('more waits than a job has attempts do not end the run, also when the sign-in is what is refused', async () => {
    const m = new MemoryConnector().put(...originals(2))
    let left = 12
    const open = m.open.bind(m)
    m.open = async () => {
      if (left-- > 0) throw throttled('60')
      return open()
    }
    const id = await connected()
    const { outcomes, run } = await sync(id, { deps: depsWith([m]) })
    expect(outcomes.filter((x) => x === 'waiting').length).toBe(12)
    expect(run).toMatchObject({ state: 'done', added: 2 })
  })

  test('a new run waits for the time an earlier one was given; Sync now asks nothing before it', async () => {
    const m = new MemoryConnector().put(...originals(1))
    const id = await connected()
    const o = { deps: depsWith([m]) }
    m.onPage = () => {
      throw throttled('600')
    }
    await start(id)
    await runJob((await nextJob(id))!, o)
    const until = now().getTime() + 600_000
    m.onPage = null
    // the run ends (its source was paused and goes on again), and a person asks for another
    await w.t.admin`update knowledge_sources set state = 'paused' where id = ${id}`
    await w.t.admin`update jobs set run_at = ${now()} where id = ${(await nextJob(id))!.id}`
    expect(await runJob((await nextJob(id))!, o)).toBe('stopped')
    await w.t.admin`update knowledge_sources set state = 'active' where id = ${id}`
    m.forget()
    const res = await w.call(P.editor, 'POST', `${path(id)}/sync`)
    expect(KnowledgeSourceResult.parse(res.body).source.sync!.waitUntil).toBe(new Date(until).toISOString())
    expect(await runJob((await nextJob(id))!, o)).toBe('waiting')
    expect([m.calls, (await nextJob(id))!.run_at.getTime()]).toEqual([[], until])
    await drain(id, o)
    expect(await lastRun(id)).toMatchObject({ state: 'done', added: 1 })
  })

  test('a run that only waited for 8 hours ends as failed; one that gets on between its waits does not', async () => {
    const m = new MemoryConnector().put(...originals(3))
    const id = await connected()
    const metrics = measured()
    const o = { deps: depsWith([m], { metrics: metrics.metrics }) }
    m.onPage = () => {
      throw throttled('3600')
    }
    const began = now().getTime()
    const { outcomes, run } = await sync(id, o)
    expect([outcomes.length, outcomes[outcomes.length - 1], run.error_code]).toEqual([9, 'failed', 'throttled'])
    expect(now().getTime() - began).toBe(8 * HOUR)
    expect(metrics.values()['knowledge_sync_runs_total{state="failed"}']).toBe(1)
    m.onPage = null
    const seen = new Set<string>()
    m.onRead = (item) => {
      if (seen.has(item.externalId)) return
      seen.add(item.externalId)
      throw throttled('18000')
    }
    const copies = { ...o, options: { copiesPerSource: 1 } }
    const second = await sync(id, copies)
    expect(second.outcomes.filter((x) => x === 'waiting').length).toBeGreaterThanOrEqual(3)
    expect(second.run).toMatchObject({ state: 'done', added: 3 })
  })
})

describe('an expired marker', () => {
  test('one new full listing: no unchanged file is read, and what is missing is withdrawn only when it ended', async () => {
    const m = new MemoryConnector().put(...originals(12))
    m.pageSize = 5
    const id = await connected()
    const metrics = measured()
    const o = { deps: depsWith([m], { metrics: metrics.metrics }), options: MANY }
    await sync(id, o)
    await converted(id)
    m.forget().remove('doc-0002', 'doc-0003').change('doc-0004', { text: 'Four is new.' })
    m.onPage = (marker) => {
      if (marker?.startsWith('since:12')) throw new ConnectorError('marker_expired')
    }
    await start(id)
    expect(await runJob((await nextJob(id))!, o)).toBe('stopped')
    const runs = (await w.t.admin`select kind, state, error_code from knowledge_sync_runs where source_id = ${id} order by started_at, id`) as unknown[]
    expect(runs.slice(1)).toEqual([
      { kind: 'changes', state: 'stopped', error_code: 'marker_expired' },
      { kind: 'full', state: 'listing', error_code: null },
    ])
    while ((await lastRun(id)).state !== 'done') {
      expect((await files(id)).every((f) => f.source_state === 'current')).toBe(true)
      await runJob((await nextJob(id))!, o)
    }
    expect(await lastRun(id)).toMatchObject({ kind: 'full', listed: 10, unchanged: 9, changed: 1, added: 0, withdrawn: 2 })
    expect(m.reads).toEqual(['doc-0004'])
    expect((await files(id)).filter((f) => f.source_state === 'withdrawn').map((f) => f.external_id)).toEqual(['doc-0002', 'doc-0003'])
    // two pages after the refused one; the next run goes on from the new marker
    expect(m.pages).toBe(3)
    m.forget()
    expect((await sync(id, o)).run).toMatchObject({ kind: 'changes', state: 'done', listed: 0 })
    expect(m.pages).toBe(1)
    expect(metrics.values()).toMatchObject({ 'knowledge_sync_runs_total{state="stopped"}': 1, 'knowledge_sync_items_total{result="withdrawn"}': 2 })
  })

  test('in the middle of the changes: what an earlier page called gone and the new listing names stays', async () => {
    const m = new MemoryConnector().put(...originals(6))
    m.pageSize = 2
    const id = await connected()
    const o = { deps: depsWith([m]), options: MANY }
    await sync(id, o)
    m.remove('doc-0001', 'doc-0002', 'doc-0005')
    await start(id)
    await runJob((await nextJob(id))!, o)
    m.put(originals(3)[1]!)
    m.onPage = (marker) => {
      if (marker?.startsWith('since:')) throw new ConnectorError('marker_expired')
    }
    await drain(id, o)
    expect(await lastRun(id)).toMatchObject({ kind: 'full', state: 'done', withdrawn: 2 })
    expect((await files(id)).filter((f) => f.source_state === 'withdrawn').map((f) => f.external_id)).toEqual(['doc-0002', 'doc-0005'])
    expect(await items(id)).toEqual([])
  })

  test('a source that forgets every marker at once: the full listing fails, and does not start for ever', async () => {
    const m = new MemoryConnector().put(...originals(4))
    m.pageSize = 2
    m.onPage = (marker) => {
      if (marker !== null) throw new ConnectorError('marker_expired')
    }
    const id = await connected()
    const { outcomes, run } = await sync(id, { deps: depsWith([m]) })
    expect(outcomes).toEqual(['went_on', 'failed'])
    expect(run).toMatchObject({ kind: 'full', state: 'failed', error_code: 'marker_expired' })
    expect(await nextJob(id)).toBeNull()
  })
})

describe('a mass withdrawal', () => {
  /** A source of 160 files, and the run after `gone` of them left. */
  async function lost(gone: number, opts: { full?: boolean; projectId?: string | null } = {}) {
    const m = new MemoryConnector().put(...originals(160))
    const id = await connected({ projectId: opts.projectId, name: 'Policies library' })
    const o = { deps: depsWith([m], { notifier: w.deps.notifier }), options: MANY }
    await sync(id, o)
    const ids = originals(160).slice(0, gone).map((x) => x.id)
    m.remove(...ids)
    return { m, id, o, ids, run: (await sync(id, o, { full: opts.full })).run }
  }
  const states = async (id: string) => {
    const all = await files(id)
    return [all.filter((f) => f.source_state === 'current').length, all.filter((f) => f.source_state === 'withdrawn').length]
  }
  const answer = (who: (typeof P)[keyof typeof P] | null, id: string, question: string, how: 'withdraw' | 'keep', orgId = A) => w.call(who, 'POST', `${path(id, orgId)}/withdrawal`, { id: question, answer: how })

  test('a third of the files gone: the run stops and changes none of them, in both kinds of run; 49 are withdrawn at once', async () => {
    for (const full of [false, true]) {
      const { id, run } = await lost(53, { full })
      expect(run).toMatchObject({ kind: full ? 'full' : 'changes', state: 'stopped', error_code: 'mass_withdrawal', withdrawn: 0, ended: true })
      expect(await states(id)).toEqual([160, 0])
      const s = await shown(id)
      expect(s.sync!.withdrawal).toMatchObject({ files: 53, of: 160, askedAt: now().toISOString() })
      expect([s.withdrawnCount, s.sync!.failedRuns, s.sync!.syncedAt]).toEqual([0, 0, now().toISOString()])
      await clearSources()
    }
    const { id, run } = await lost(49)
    expect(run).toMatchObject({ state: 'done', withdrawn: 49 })
    expect(await states(id)).toEqual([111, 49])
    expect((await shown(id)).sync!.withdrawal).toBeNull()
  })

  test('who is asked, and who may answer: Admins, not the project’s editors, no token, nobody else', async () => {
    const { id } = await lost(60)
    const asked = await told('specs.knowledge_source.withdrawal')
    expect(names(asked)).toEqual(['admin', 'owner'])
    expect(asked[0]!.payload).toEqual({ sourceId: id, sourceName: 'Policies library', projectId: project, projectKey: 'SYN' })
    const question = (await shown(id)).sync!.withdrawal!.id
    expect((await answer(P.viewer, id, question, 'withdraw')).status).toBe(403)
    expect((await answer(P.editor, id, question, 'withdraw')).status).toBe(403)
    expect((await answer(P.outsider, id, question, 'withdraw')).status).toBe(404)
    expect((await answer(P.outsider, id, question, 'withdraw', B)).status).toBe(404)
    expect((await answer(null, id, question, 'withdraw')).status).toBe(401)
    for (const body of [{}, { id: question }, { id: question, answer: 'yes' }, { id: 'x', answer: 'keep' }, { id: question, answer: 'keep', more: 1 }]) expect((await w.call(P.admin, 'POST', `${path(id)}/withdrawal`, body)).status).toBe(400)
    expect(await states(id)).toEqual([160, 0])
    const res = await answer(P.admin, id, question, 'withdraw')
    expect(res.status).toBe(200)
    expect(KnowledgeSourceResult.parse(res.body).source).toMatchObject({ withdrawnCount: 60, sync: { withdrawal: null } })
    expect(await states(id)).toEqual([100, 60])
    expect(why(await answer(P.owner, id, question, 'keep'))).toEqual([409, 'conflict', 'withdrawal_answered'])
    const rows = (await w.t.admin`select action, actor_type, details from audit_events where target_id = ${id} and action like '%withdrawal%' order by created_at, action desc`.catch(
      () => w.t.admin`select action, actor_type, details from audit_events where target_id = ${id} and action like '%withdrawal%' order by action`,
    )) as Array<{ action: string; actor_type: string; details: unknown }>
    expect(rows.sort((x, y) => (x.action < y.action ? 1 : -1))).toEqual([
      { action: 'specs.knowledge.source_withdrawal_asked', actor_type: 'system', details: { project_id: project, files: 60, of: 160 } },
      { action: 'specs.knowledge.source_withdrawal_answered', actor_type: 'user', details: { project_id: project, answer: 'withdraw', files: 60 } },
    ])
  })

  test('later runs go on: further files join the question, files that are back leave it, and an old question is not answered', async () => {
    const { m, id, o } = await lost(60)
    const first = (await shown(id)).sync!.withdrawal!
    m.remove('doc-0100').change('doc-0120', { text: 'New words.' })
    w.clock.now += HOUR
    expect((await sync(id, o)).run).toMatchObject({ state: 'stopped', error_code: 'mass_withdrawal', changed: 1, withdrawn: 0 })
    const second = (await shown(id)).sync!.withdrawal!
    expect(second).toMatchObject({ files: 61, of: 160, askedAt: first.askedAt })
    expect(why(await answer(P.owner, id, first.id, 'withdraw'))).toEqual([409, 'conflict', 'withdrawal_changed'])
    expect(await states(id)).toEqual([160, 0])
    // nobody is told a second time
    expect((await told('specs.knowledge_source.withdrawal')).length).toBe(2)

    m.put(...originals(40))
    expect((await sync(id, o)).run).toMatchObject({ state: 'done', withdrawn: 0 })
    const third = (await shown(id)).sync!.withdrawal!
    expect([third.files, third.id === second.id]).toEqual([21, false])
    // a run that finds nothing new leaves the question as it is
    expect((await sync(id, o)).run).toMatchObject({ state: 'done' })
    expect((await shown(id)).sync!.withdrawal).toEqual(third)
    m.put(...originals(60), originals(101)[100]!)
    await sync(id, o)
    expect((await shown(id)).sync!.withdrawal).toBeNull()
    expect(await states(id)).toEqual([160, 0])
  })

  test('kept files stay current: a full listing without them does not ask again, and a new deletion of one counts', async () => {
    const { m, id, o, ids } = await lost(60)
    expect((await answer(P.owner, id, (await shown(id)).sync!.withdrawal!.id, 'keep')).status).toBe(200)
    expect(await states(id)).toEqual([160, 0])
    expect((await sync(id, o, { full: true })).run).toMatchObject({ kind: 'full', state: 'done', withdrawn: 0, unchanged: 100 })
    expect((await shown(id)).sync!.withdrawal).toBeNull()
    // the right is back, and the full listing names them again; then one is deleted there
    m.put(...originals(60))
    await sync(id, o, { full: true })
    m.remove(ids[0]!)
    expect((await sync(id, o)).run).toMatchObject({ state: 'done', withdrawn: 1 })
    m.remove(ids[1]!)
    expect((await sync(id, o, { full: true })).run).toMatchObject({ kind: 'full', withdrawn: 1 })
    expect(await states(id)).toEqual([158, 2])
  })

  test('a source of the organisation’s own files asks its Owners and Admins; two answers at once: one counts', async () => {
    const { id } = await lost(60, { projectId: null })
    const asked = await told('specs.knowledge_source.withdrawal')
    expect(names(asked)).toEqual(['admin', 'owner'])
    expect(asked[0]!.payload).toMatchObject({ projectId: null, projectKey: null })
    const question = (await shown(id)).sync!.withdrawal!.id
    expect((await answer(P.editor, id, question, 'keep')).status).toBe(403)
    const both = await Promise.all([answer(P.owner, id, question, 'withdraw'), answer(P.admin, id, question, 'keep')])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(await states(id)).toEqual(both[0]!.status === 200 ? [100, 60] : [160, 0])
  })

  test('a file someone deletes here while the question is open is not counted, and the source can be let go', async () => {
    const { id } = await lost(60)
    await w.t.admin`update knowledge_files set status = 'deleted', name = 'deleted:' || id where source_id = ${id} and external_id = 'doc-0001'`
    const s = await shown(id)
    expect(s.sync!.withdrawal).toMatchObject({ files: 59, of: 159 })
    expect(KnowledgeSourceResult.parse((await answer(P.admin, id, s.sync!.withdrawal!.id, 'withdraw')).body).source).toMatchObject({ fileCount: 159, withdrawnCount: 59 })
  })
})

describe('what was not copied', () => {
  type Page = { items: Array<Record<string, unknown>>; nextCursor: string | null }
  const list = async (id: string, query = '') => (await w.call(P.editor, 'GET', `${path(id)}/not-copied${query}`)).body as unknown as Page

  async function broken() {
    const m = new MemoryConnector().put(
      ...originals(5, (i) => ({ folders: ['Handbook'], url: i === 0 ? null : undefined })),
      { id: 'film', name: 'Film.mp4', text: 'x', contentType: 'video/mp4' },
      { id: 'big', name: 'Big.md', text: 'x'.repeat(500) },
    )
    const bad = { on: true }
    m.onRead = (item) => {
      if (bad.on && item.externalId.startsWith('doc-000')) throw new Error('socket hang up')
    }
    m.put({ id: 'fine', name: 'Fine.md', text: 'Fine.' })
    const id = await connected()
    const deps = depsWith([m])
    const small = { ...deps, config: { ...deps.config, fileMaxBytes: 100 } }
    expect((await sync(id, { deps: small })).run).toMatchObject({ state: 'done', added: 1, failed: 5, left_out: 2 })
    return { m, id, bad, deps, small }
  }

  test('each has its reason, in pages, for who may manage the files; all are tried again together', async () => {
    const { m, id, bad, deps } = await broken()
    expect((await shown(id)).sync!.notCopied).toBe(7)
    const first = await list(id, '?limit=4')
    expect([first.items.length, first.nextCursor !== null]).toEqual([4, true])
    const second = await list(id, `?limit=4&cursor=${encodeURIComponent(first.nextCursor!)}`)
    expect([second.items.length, second.nextCursor]).toEqual([3, null])
    const all = [...first.items, ...second.items]
    expect(all.map((x) => [x.externalId, x.state, x.reason]).sort()).toEqual([
      ['big', 'left_out', 'too_large'],
      ...[0, 1, 2, 3, 4].map((i) => [`doc-000${i}`, 'failed', 'unavailable']),
      ['film', 'left_out', 'unsupported_type'],
    ])
    expect(all.find((x) => x.externalId === 'doc-0000')).toEqual({ externalId: 'doc-0000', name: 'Chapter 0.md', folderPath: ['Handbook'], url: null, state: 'failed', reason: 'unavailable' })
    expect((await w.call(P.viewer, 'GET', `${path(id)}/not-copied`)).status).toBe(403)
    expect((await w.call(P.outsider, 'GET', `${path(id)}/not-copied`)).status).toBe(404)
    expect((await w.call(null, 'GET', `${path(id)}/not-copied`)).status).toBe(401)
    for (const query of ['?cursor=x', '?cursor=unavailable:xyz', '?limit=0', '?limit=101']) expect((await w.call(P.editor, 'GET', `${path(id)}/not-copied${query}`)).status).toBe(400)

    bad.on = false
    m.forget()
    expect((await w.call(P.viewer, 'POST', `${path(id)}/retry`)).status).toBe(403)
    expect((await w.call(P.outsider, 'POST', `${path(id)}/retry`)).status).toBe(404)
    expect((await w.call(P.editor, 'POST', `${path(id)}/retry`)).status).toBe(200)
    await drain(id, { deps })
    // the limit is higher now, so the large one came too; what is no document stays out, and was not asked for
    expect(await lastRun(id)).toMatchObject({ kind: 'changes', state: 'done', listed: 7, added: 6, left_out: 1, failed: 0 })
    expect(m.reads.sort()).toEqual(['big', 'doc-0000', 'doc-0001', 'doc-0002', 'doc-0003', 'doc-0004'])
    expect((await list(id)).items.map((x) => x.externalId)).toEqual(['film'])
    const soon = await w.call(P.editor, 'POST', `${path(id)}/retry`)
    expect([soon.status, soon.headers.get('retry-after')]).toEqual([429, '300'])
  })

  test('while a run is open none starts, and the next one takes them; a paused source and one of a script answer 409', async () => {
    const { m, id, bad, small } = await broken()
    m.put({ id: 'more', name: 'More.md', text: 'More.' })
    await start(id)
    // the failed ones are this run's anyway; the ones left out are asked for now
    expect((await w.call(P.editor, 'POST', `${path(id)}/retry`)).status).toBe(200)
    expect(Number(((await w.t.admin`select count(*)::int as n from knowledge_sync_runs where source_id = ${id}`) as Array<{ n: number }>)[0]!.n)).toBe(2)
    bad.on = false
    await drain(id, { deps: small })
    expect((await list(id)).items.map((x) => x.externalId).sort()).toEqual(['big', 'film'])
    expect((await sync(id, { deps: depsWith([m]) })).run).toMatchObject({ listed: 2, added: 1, left_out: 1 })
    await w.t.admin`update knowledge_sources set state = 'paused' where id = ${id}`
    expect(why(await w.call(P.editor, 'POST', `${path(id)}/retry`))).toEqual([409, 'conflict', 'source_paused'])
    const made = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/knowledge-sources`, { name: 'By a script too' })
    const script = KnowledgeSourceResult.parse(made.body).source
    expect(why(await w.call(P.editor, 'POST', `${path(script.id)}/retry`))).toEqual([409, 'conflict', 'source_not_synced'])
    expect((await list(script.id)).items).toEqual([])
  })

  test('a run that ends before their turn gives them back with their reasons, and a later one copies them', async () => {
    const { m, id, bad, small } = await broken()
    const failed = async () => (await list(id)).items.filter((x) => x.state === 'failed').map((x) => [x.externalId, x.reason])
    const five = [0, 1, 2, 3, 4].map((i) => [`doc-000${i}`, 'unavailable'])
    expect((await failed()).sort()).toEqual(five)
    // the right is gone while it lists, or while it copies; the source is paused; the run lost its job
    const noRight = () => {
      throw new ConnectorError('unauthorized')
    }
    m.onPage = noRight
    expect((await sync(id, { deps: small })).run).toMatchObject({ state: 'failed', error_code: 'unauthorized', listed: 5 })
    m.onPage = null
    expect((await failed()).sort()).toEqual(five)
    const flaky = m.onRead
    m.onRead = noRight
    expect((await sync(id, { deps: small })).run).toMatchObject({ state: 'failed', error_code: 'unauthorized', listed: 5 })
    m.onRead = flaky
    expect((await failed()).sort()).toEqual(five)
    await start(id)
    await w.t.admin`update knowledge_sources set state = 'paused' where id = ${id}`
    await drain(id, { deps: small })
    await w.t.admin`update knowledge_sources set state = 'active' where id = ${id}`
    expect(await lastRun(id)).toMatchObject({ state: 'stopped' })
    expect((await failed()).sort()).toEqual(five)
    await start(id)
    await w.t.admin`update jobs set status = 'dead' where id = ${(await nextJob(id))!.id}`
    w.clock.now += SYNC_LOST_AFTER_MS + 1000
    expect((await startDueSyncs(small, { db: w.t.db, now, log: log.logger })).lost).toBe(1)
    expect(await lastRun(id)).toMatchObject({ state: 'failed', error_code: 'lost' })
    expect((await failed()).sort()).toEqual(five)

    // what is left out stays so: nobody asked for it
    bad.on = false
    m.forget()
    expect((await sync(id, { deps: small })).run).toMatchObject({ kind: 'changes', state: 'done', listed: 5, added: 5, failed: 0 })
    expect(m.reads.length).toBe(5)
    expect((await list(id)).items.map((x) => x.externalId).sort()).toEqual(['big', 'film'])
  })

  test('the kill switch off: no new try, and the list still shows', async () => {
    const { id } = await broken()
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_sync', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ deps: { flags } })
    expect(why(await off.call(P.editor, 'POST', `${path(id)}/retry`))).toEqual([403, 'feature_disabled', undefined])
    expect((await off.call(P.editor, 'GET', `${path(id)}/not-copied`)).status).toBe(200)
    await flags.stop()
  })
})

describe('a source that keeps failing', () => {
  const failing = () => {
    const m = new MemoryConnector().put(...originals(1))
    m.onPage = () => {
      throw new ConnectorError('unauthorized')
    }
    return m
  }

  test('the third failed run in a row tells the Owners and Admins once, until one ends well', async () => {
    const m = failing()
    const id = await connected({ name: 'Policies library' })
    const o = { deps: depsWith([m], { notifier: w.deps.notifier }) }
    for (let i = 1; i <= 2; i++) await sync(id, o)
    expect(await told('specs.knowledge_source.failing')).toEqual([])
    for (let i = 3; i <= 5; i++) await sync(id, o)
    const people = await told('specs.knowledge_source.failing')
    expect(names(people)).toEqual(['admin', 'owner'])
    expect(people[0]!.payload).toEqual({ sourceId: id, sourceName: 'Policies library', projectId: project, projectKey: 'SYN' })
    expect((await shown(id)).sync).toMatchObject({ failedRuns: 5, run: { state: 'failed', errorCode: 'unauthorized' } })
    m.onPage = null
    await sync(id, o)
    expect((await shown(id)).sync!.failedRuns).toBe(0)
    m.onPage = failing().onPage
    for (let i = 1; i <= 3; i++) await sync(id, o)
    expect((await told('specs.knowledge_source.failing')).length).toBe(4)
  })

  test('runs that lost their job count too, and a run that stopped does not', async () => {
    const m = failing()
    const deps = depsWith([m], { notifier: w.deps.notifier })
    const id = await connected()
    for (let i = 1; i <= 2; i++) await sync(id, { deps })
    await start(id)
    await w.t.admin`update knowledge_sources set state = 'paused' where id = ${id}`
    await drain(id, { deps })
    expect((await shown(id)).sync!.failedRuns).toBe(2)
    await w.t.admin`update knowledge_sources set state = 'active' where id = ${id}`
    await start(id)
    await w.t.admin`update jobs set status = 'dead' where id = ${(await nextJob(id))!.id}`
    w.clock.now += SYNC_LOST_AFTER_MS + 1000
    const run = () => startDueSyncs(deps, { db: w.t.db, now, log: log.logger })
    // two passes at once end it once
    const [a, b] = await Promise.all([run(), run()])
    expect(a.lost + b.lost).toBe(1)
    expect((await shown(id)).sync).toMatchObject({ failedRuns: 3, run: { state: 'failed', errorCode: 'lost' } })
    expect(names(await told('specs.knowledge_source.failing'))).toEqual(['admin', 'owner'])
  })
})

describe('a run at the same moment as a person', () => {
  /** A person's change holds the source, a job of its run begins and waits for that, and then the change goes on to what the job may hold. */
  async function beside<T>(id: string, job: () => Promise<T>, goesOn: (tx: OrgTx) => Promise<unknown>, how: 'changes' | 'names' = 'changes'): Promise<T> {
    let came: Promise<T> | undefined
    await w.t.db.withOrg(
      A,
      async (tx) => {
        await tx.named('test.person_holds')`select 1 from knowledge_sources where id = ${id} ${how === 'changes' ? tx.fragment`for no key update` : tx.fragment`for key share`}`
        came = job()
        came.catch(() => {})
        for (let i = 0; ; i++) {
          const [waiting] = (await w.t.admin`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`) as [{ n: number }]
          if (waiting.n > 0) break
          if (i > 400) throw new Error('the job did not wait for the source')
          await Bun.sleep(25)
        }
        await goesOn(tx)
      },
      { files: 'platform' },
    )
    return came!
  }
  const paused = (id: string) => (tx: OrgTx) => stopOpenRuns(tx, [id], now())

  test.each([
    ['fails', 'unauthorized'],
    ['is told to wait', 'throttled'],
    ['starts over', 'marker_expired'],
  ] as const)('one that %s while its connection is paused: the pause counts, and the job finds the run ended', async (_, code) => {
    const m = new MemoryConnector().put(...originals(2))
    const id = await connected()
    const o = { deps: depsWith([m]) }
    await sync(id, o)
    await converted(id)
    m.onPage = () => {
      throw new ConnectorError(code)
    }
    await start(id)
    const job = (await nextJob(id))!
    expect(await beside(id, () => runJob(job, o), paused(id))).not.toBeInstanceOf(DbDeadlockError)
    expect(await lastRun(id)).toMatchObject({ kind: 'changes', state: 'stopped', error_code: 'source_paused' })
    expect(((await w.t.admin`select count(*)::int as n from knowledge_sync_runs where source_id = ${id}`) as [{ n: number }])[0].n).toBe(2)
  })

  test('one that lost its job, and one that ends, while the readers of its files are asked for again', async () => {
    const m = new MemoryConnector().put(...originals(2))
    const id = await connected()
    const o = { deps: depsWith([m]) }
    const again = (tx: OrgTx) => tx.named('test.readers_again')`update knowledge_files set access_checked_at = null where source_id = ${id}`
    await start(id)
    await runJob((await nextJob(id))!, o)
    // the files are there, and the last step of the run comes: it changes them, and then says so at the source
    const last = (await nextJob(id))!
    expect(await beside(id, () => runJob(last, o), again)).toBe('done')
    expect(await lastRun(id)).toMatchObject({ state: 'done', added: 2 })

    await start(id)
    w.clock.now += SYNC_LOST_AFTER_MS + 1
    await beside(id, () => startDueSyncs(o.deps, { db: w.t.db, now, log: log.logger }), paused(id))
    expect(await lastRun(id)).toMatchObject({ state: 'stopped', error_code: 'source_paused' })
  })

  test('a source is deleted while its readers are listed: the list is stored, and the source goes', async () => {
    const m = new MemoryConnector().put(...originals(2))
    const id = await connected()
    await sync(id, { deps: depsWith([m]) })
    await converted(id)
    const kept = (await files(id)).map((f) => f.id)
    await w.t.admin`update knowledge_sources set state = 'disconnected', readers_rule = 'everyone' where id = ${id}`
    // a list of readers names the source and then changes the files
    const listed = (tx: OrgTx) => tx.named('test.readers_listed')`update knowledge_files set access_checked_at = ${now()} where source_id = ${id}`
    expect((await beside(id, () => w.call(P.owner, 'DELETE', path(id)), listed, 'names')).status).toBe(204)
    const left = (await w.t.admin`select source_id, access_checked_at is not null as listed from knowledge_files where id = any(${`{${kept.join()}}`}::uuid[])`) as Array<{ source_id: string | null; listed: boolean }>
    expect(left).toEqual(kept.map(() => ({ source_id: null, listed: true })))
  })
})

describe('how late the worst source is', () => {
  const DAY = 24 * HOUR
  const late = (enabled: (orgId: string) => boolean = () => true) => latestSource(w.t.db, enabled, now())
  /** A source that synced well just now, every hour. */
  async function synced(deps: SyncDeps, opts: Parameters<typeof connected>[0] = {}): Promise<string> {
    const id = await connected(opts)
    await w.t.db.withOrg(opts.orgId ?? A, (tx) => beginSyncing(tx, id, now()))
    await drain(id, { deps })
    return id
  }

  test('24 hours after a sync was due it is a day late; a paused one, a switched off one and one that is not scheduled are not', async () => {
    const deps = depsWith([new MemoryConnector().put(...originals(1))])
    const id = await synced(deps)
    await connected() // never scheduled
    expect(await late()).toBe(0)
    w.clock.now += HOUR
    expect(await late()).toBe(0)
    w.clock.now += DAY
    expect(await late()).toBe(86_400)
    w.clock.now += 1000
    expect(await late()).toBe(86_401)
    expect(await late((orgId) => orgId !== A)).toBe(0)
    await w.t.admin`update knowledge_sources set state = 'paused' where id = ${id}`
    expect(await late()).toBe(0)
    // it goes on: its first run counts from now
    await w.t.admin`update knowledge_sources set state = 'active' where id = ${id}`
    await w.t.db.withOrg(A, (tx) => beginSyncing(tx, id, now()))
    expect(await late()).toBe(0)
    w.clock.now += HOUR + 5000
    expect(await late()).toBe(5)
  })

  test('the sources of an organisation that is suspended, or will be deleted, are not late while it is', async () => {
    await synced(depsWith([new MemoryConnector().put(...originals(1))]), { orgId: B })
    w.clock.now += HOUR + DAY
    expect(await late()).toBe(86_400)
    try {
      await w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'test', suspended_by = 'operator' where id = ${B}`
      expect(await late()).toBe(0)
      await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${B}`
      expect(await late()).toBe(86_400)
      await w.t.admin`update organizations set deleted_at = now() where id = ${B}`
      expect(await late()).toBe(0)
    } finally {
      await w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null, deleted_at = null where id = ${B}`
    }
  })

  test('nor those of a project that was archived or whose system was switched off', async () => {
    await synced(depsWith([new MemoryConnector().put(...originals(1))]))
    w.clock.now += HOUR + DAY
    expect(await late()).toBe(86_400)
    const turnOn = await switchOff(w.t.admin, A, project)
    try {
      expect(await late()).toBe(0)
      await turnOn()
      expect(await late()).toBe(86_400)
      await w.t.admin`update spec_projects set archived_at = now() where id = ${project}`
      expect(await late()).toBe(0)
    } finally {
      await turnOn()
      await w.t.admin`update spec_projects set archived_at = null where id = ${project}`
    }
  })

  test('failed runs do not make a source less late, a first sync that moves is not late, and one that stands still is', async () => {
    const m = new MemoryConnector().put(...originals(3))
    m.pageSize = 1
    const deps = depsWith([m])
    const id = await synced(deps)
    w.clock.now += DAY
    m.onPage = () => {
      throw new ConnectorError('unauthorized')
    }
    await sync(id, { deps })
    expect(await late()).toBe(23 * 3600)
    // an open run that was refused so far does not hide it either
    m.onPage = () => {
      throw new ConnectorError('throttled', { retryAfter: '60' })
    }
    await start(id)
    await runJob((await nextJob(id))!, { deps })
    expect(await late()).toBe(23 * 3600)
    await clearSources()

    m.onPage = null
    const first = await connected()
    await w.t.db.withOrg(A, (tx) => beginSyncing(tx, first, now()))
    for (let i = 0; i < 3; i++) {
      w.clock.now += 20 * HOUR
      await runJob((await nextJob(first))!, { deps })
      expect(await late()).toBe(0)
    }
    w.clock.now += 25 * HOUR
    expect(await late()).toBe(DAY / 1000)
  })

  test('the worker sets the gauge, and keeps the last value when it cannot look', async () => {
    const metrics = createHttpMetrics()
    const id = await synced(depsWith([new MemoryConnector().put(...originals(1))]))
    w.clock.now += DAY + HOUR
    let db: Pick<typeof w.t.db, 'system'> = w.t.db
    const stops: Array<() => Promise<void> | void> = []
    const sampler = startSyncLateGauge({ db: { system: (...args: Parameters<typeof w.t.db.system>) => db.system(...args) } as typeof w.t.db, enabled: () => true, gauge: metrics.knowledgeSyncLate, lifecycle: { onShutdown: (_name: string, stop: () => Promise<void>) => void stops.push(stop) } as never, logger: log.logger, now })
    await sampler.sample()
    expect(metrics.registry.render()).toContain('\nknowledge_sync_late_seconds 86400')
    db = { system: () => Promise.reject(new Error('no database')) } as never
    await sampler.sample()
    expect(metrics.knowledgeSyncLate.get()).toBe(86_400)
    expect(log.lines.join('\n')).toContain('knowledge.sync_late_failed')
    db = w.t.db
    await w.t.admin`update knowledge_sources set state = 'paused' where id = ${id}`
    await sampler.sample()
    expect(metrics.knowledgeSyncLate.get()).toBe(0)
    for (const stop of stops) await stop()
  })
})
