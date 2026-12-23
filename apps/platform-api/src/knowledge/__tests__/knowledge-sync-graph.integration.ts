/**
 * SRC-5.2 (#905): the sync against the made-up Microsoft of SRC-2.2 (`test/fakes/fake-graph.ts`), over HTTP, with the
 * answers Microsoft documents: 429 and 503 with `Retry-After` as seconds and as a date, 410 for an expired marker, 403
 * for a right that was taken away, and a folder that is gone from the list of changes. What the sync itself does with
 * each is tested in detail by knowledge-sync-waits.integration.ts.
 *
 * The connector is SRC-3's (`connectors/sharepoint.ts`); what it reads is knowledge-sharepoint.integration.ts's.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { APP, closeGraphWorld, freshGraph, graphDeps as deps, library, librarySource, LIST, listed, openGraphWorld, served, server, site } from './graph-world.ts'
import { A, clearSources, drain, files, lastRun, log, MANY, nextJob, now, P, runJob, start, sync, w } from './sync-world.ts'

setDefaultTimeout(60_000)

beforeAll(() => openGraphWorld('kgraph'), 120_000)
afterAll(closeGraphWorld)
beforeEach(async () => {
  await clearSources()
  await freshGraph()
})
afterEach(() => server.clearFaults())

describe('a Microsoft that asks for time', () => {
  test('429 with Retry-After: 120 while files are read: no request for 120 seconds, and every file is copied once', async () => {
    library.fill({ files: 60 })
    site.library('Other').fill({ files: 5 })
    const o = { deps: deps(), options: MANY }
    const id = await librarySource()
    const otherId = await librarySource(site.library('Other'))
    server.fail({ path: '/items/', skip: 20 }, { kind: 'status', status: 429, retryAfter: 120 })
    await start(id)
    // the list, then the places of its files in their folders
    for (let i = 0; i < 2; i++) expect(await runJob((await nextJob(id))!, o)).toBe('went_on')
    const at = now().getTime()
    const copying = (await nextJob(id))!
    expect(await runJob(copying, o)).toBe('waiting')
    expect(server.seen.filter((s) => s.status === 429)).toHaveLength(1)
    expect((await w.t.admin`select status, attempts from jobs where id = ${copying.id}`)[0]).toEqual({ status: 'done', attempts: 1 })

    // Another library of the same Microsoft is synced meanwhile
    expect((await sync(otherId, o)).run).toMatchObject({ state: 'done', added: 5 })
    server.forget()
    w.clock.now = at + 119_000
    expect(await runJob((await nextJob(id))!, o)).toBe('waiting')
    expect(server.requests).toBe(0)

    await drain(id, o)
    expect(server.seen[0]!.at).toBeGreaterThanOrEqual(at + 120_000)
    expect(await lastRun(id)).toMatchObject({ state: 'done', added: 60, failed: 0 })
    expect((await files(id)).map((f) => f.versions)).toEqual(Array(60).fill(1))
  })

  test('503 with a date while it lists: nothing before that date, and the list goes on where it was', async () => {
    library.fill({ files: 450 })
    const o = { deps: deps(), options: MANY }
    const id = await librarySource()
    const until = Math.ceil(w.clock.now / 1000) * 1000 + 90_000
    server.fail({ path: LIST, skip: 1 }, { kind: 'status', status: 503, retryAfter: new Date(until).toUTCString() })
    await start(id)
    expect(await runJob((await nextJob(id))!, o)).toBe('went_on')
    expect(await runJob((await nextJob(id))!, o)).toBe('waiting')
    expect((await nextJob(id))!.run_at.getTime()).toBe(until)
    server.forget()
    await drain(id, o)
    expect(server.seen[0]!.at).toBeGreaterThanOrEqual(until)
    // 450 files and their folders in pages of 200: the first page is not listed again
    expect(server.seen.filter((s) => s.path.includes(LIST) && !s.path.includes('token='))).toHaveLength(0)
    expect(await lastRun(id)).toMatchObject({ state: 'done', added: 450 })
    expect([served().length, new Set(server.seen.filter((s) => /\/items\/[^/]+\?/.test(s.path)).map((s) => s.path)).size]).toEqual([450, 450])
  })
})

test('a marker Microsoft no longer knows (410): one new list from the start, and only the file that changed is read', async () => {
  library.fill({ files: 250 })
  library.addFile('Handbook/Travel.md', '# Travel\n\nBook the train.')
  const o = { deps: deps(), options: MANY }
  const id = await librarySource()
  expect((await sync(id, o)).run).toMatchObject({ kind: 'full', state: 'done', added: 251 })

  library.change('Handbook/Travel.md', '# Travel\n\nBook the night train.')
  library.expireMarkers()
  w.clock.now += 3_600_000
  server.forget()
  const { outcomes } = await sync(id, o)
  expect(outcomes[0]).toBe('stopped')
  expect(server.seen.filter((s) => s.status === 410)).toHaveLength(1)
  expect(await lastRun(id)).toMatchObject({ kind: 'full', state: 'done', changed: 1, unchanged: 250, withdrawn: 0 })
  expect(served()).toHaveLength(1)
  expect(listed()).toBeGreaterThan(1)
  // the marker of the new list works
  w.clock.now += 3_600_000
  server.forget()
  expect((await sync(id, o)).run).toMatchObject({ kind: 'changes', state: 'done', listed: 0 })
  expect([listed(), served().length]).toEqual([1, 0])
})

test('a right that is taken away: on the site the run fails and withdraws nothing; a third of the files gone with a folder is asked about', async () => {
  library.fill({ files: 120 })
  for (let i = 0; i < 60; i++) library.addFile(`Contracts/Contract ${i}.md`, `# Contract ${i}`)
  const o = { deps: deps(), options: MANY }
  const id = await librarySource()
  expect((await sync(id, o)).run).toMatchObject({ state: 'done', added: 180 })

  site.grant(APP, null)
  w.clock.now += 3_600_000
  expect((await sync(id, o)).run).toMatchObject({ state: 'failed', error_code: 'unauthorized', withdrawn: 0 })
  expect((await files(id)).every((f) => f.source_state === 'current')).toBe(true)

  site.grant(APP, 'read')
  library.remove('Contracts')
  w.clock.now += 3_600_000
  expect((await sync(id, o)).run).toMatchObject({ state: 'stopped', error_code: 'mass_withdrawal', withdrawn: 0 })
  expect((await files(id)).filter((f) => f.source_state === 'current')).toHaveLength(180)
  const source = (await w.call(P.admin, 'GET', `/api/v1/orgs/${A}/spec-projects/${((await w.t.admin`select project_id from knowledge_sources where id = ${id}`)[0] as { project_id: string }).project_id}/knowledge-sources`)).body.sources.find((s: { id: string }) => s.id === id)
  expect(source.sync.withdrawal).toMatchObject({ files: 60, of: 180 })
  expect((await w.call(P.owner, 'POST', `/api/v1/orgs/${A}/knowledge-sources/${id}/withdrawal`, { id: source.sync.withdrawal.id, answer: 'withdraw' })).status).toBe(200)
  expect((await files(id)).filter((f) => f.source_state === 'withdrawn')).toHaveLength(60)
})

test('no address, token, marker or file name is in a log line', () => {
  expect(log.lines.length).toBeGreaterThan(20)
  for (const line of log.lines) expect(line).not.toMatch(/graph\.microsoft|sharepoint\.com|access_token|Travel|Contract|root\/delta|made-up/)
})
