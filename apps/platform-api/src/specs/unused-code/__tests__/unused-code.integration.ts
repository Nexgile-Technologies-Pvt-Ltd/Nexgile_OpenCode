/**
 * DBR-8 (#1019): code that is probably never used, through its routes, with a fake runner (what the helper on the machine finds is
 * tested in `packages/code-graph`; that the runner answers it, in `apps/cloud-runner`):
 *
 * - A look asks the project's agent machine once, for the person, never wakes it, and keeps the answer for everybody.
 * - Lists of calls and coverage make four classes of it: a program that ran once in the period is used, a period of 30 days is short.
 * - What a run leaves out, and putting it back.
 * - What the agent is told of it (`get_code_coverage` with `unused`), and that it looks only for who may.
 * - Who may do what, other projects and organisations, an organisation that limits code to who may open it, the switch, the limits.
 * - No name of a list, a program or a file in a log or an audit entry.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { UNUSED_CODE_LIMITS, USAGE_LIST_REFUSALS } from '@nexgile/platform-client'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { forgetRunnerWorkspace } from '../../agent-jobs/runner-workspace.ts'
import * as world from '../../config-tables/__tests__/tables-world.ts'
import { LCOV, listFile, PROGRAMS, ROUTES, ROUTINES } from './made-up-lists.ts'
import { answered, app, clearUnused, COMMIT, connect, connection, imported, importList, keep, listBody, look, looked, machine, openUnusedWorld, page, repositoryName, runner, startMachine, unusedPath, YEAR } from './unused-world.ts'

const { P, errorOf, detailsOf, good, day } = world
setDefaultTimeout(60_000)

const calls = () => runner.calls.filter((call) => call.channel === 'codeGraph:unused')
const names = (of: Awaited<ReturnType<typeof page>>) => of.items.map((i) => (i.in ? `${i.in}.${i.name}` : i.name))
const audits = async (action: string) => ((await world.w.t.admin`select details from audit_events where org_id = ${world.A} and action = ${action} order by id`) as Array<{ details: Record<string, unknown> }>).map((r) => r.details)

beforeAll(async () => {
  await openUnusedWorld('unused')
}, 120_000)
beforeEach(clearUnused)
afterAll(async () => {
  const { w, A } = world
  const all = JSON.stringify([app.logs(), w.logs(), await w.t.admin`select details from audit_events where org_id = ${A}`, await w.t.admin`select data from spec_activity where org_id = ${A}`])
  expect(all).not.toMatch(/OLDPROG|YEAREND|NEVER_CALLED|orders\.ts|Mainframe|jane\.miller/i)
  await world.closeWorld()
}, 60_000)

describe('looking at a repository', () => {
  test('before the first look, and with no machine: said, and nobody is asked', async () => {
    expect(await page()).toEqual({
      repository: { id: connection, fullName: repositoryName }, look: null, lists: [], counts: { probably_unused: 0, candidate: 0, not_seen: 0, used: 0, kept: 0 }, leftOut: { files: 0, lines: 0 }, short: false, items: [], total: 0, allowed: [],
    })
    expect(await looked()).toEqual({ state: 'asleep' })
    expect(calls()).toEqual([])
    await startMachine()
    await world.w.t.admin`update workspaces set state = 'provisioning' where id = ${(await machine())!}`
    expect(await looked()).toEqual({ state: 'starting' })
    await world.w.t.admin`update workspaces set state = 'running' where id = ${(await machine())!}`
    forgetRunnerWorkspace()
  })

  test('asks once, for the person, and everybody then reads the answer without the machine', async () => {
    expect(await looked()).toEqual({ state: 'answered', commit: COMMIT, found: 5 })
    expect(calls()).toEqual([expect.objectContaining({ target: { orgId: world.A, workspaceId: (await machine())! }, args: ['engine-ws', { repository: repositoryName }], actingFor: { userId: P.editor.userId }, wake: false })])
    const seen = await page('?view=candidate')
    expect(seen.look).toMatchObject({ commit: COMMIT, files: 24, cut: false, by: { id: P.editor.userId }, namedTotal: 2 })
    expect(seen.look!.named).toEqual([{ name: 'CALLED_BY_NAME', what: 'procedure', in: 'OLD_API', file: 'db/old_api.pkb', line: 9, url: `https://github.com/${repositoryName}/blob/${COMMIT}/db/old_api.pkb#L9`, at: { file: 'db/job_table.sql', line: 1, url: `https://github.com/${repositoryName}/blob/${COMMIT}/db/job_table.sql#L1` } }, { name: 'check-embed.mjs', what: 'file', in: null, file: 'tools/check-embed.mjs', line: 1, url: `https://github.com/${repositoryName}/blob/${COMMIT}/tools/check-embed.mjs#L1`, at: { file: 'deploy/role.yaml', line: 1, url: `https://github.com/${repositoryName}/blob/${COMMIT}/deploy/role.yaml#L1`, name: 'create' } }])
    // without a list nothing is called unused, and nothing is left out; a route is no candidate, since nothing here can say who asks for it
    expect(seen).toMatchObject({ counts: { probably_unused: 0, candidate: 5, not_seen: 0, used: 0, kept: 0 }, leftOut: { files: 0, lines: 0 }, total: 5 })
    expect(names(seen)).toEqual(['neverWired', 'OLDPROG', 'YEAREND', 'CLEAN_UP', 'OLD_API.NEVER_CALLED'])
    expect(seen.items[3]).toEqual({ name: 'CLEAN_UP', what: 'procedure', in: null, file: 'db/clean_up.sql', line: 2, url: `https://github.com/${repositoryName}/blob/${COMMIT}/db/clean_up.sql#L2`, lines: 5, why: 'only_unused', by: 'NEVER_CALLED', runs: null, class: 'candidate', seen: null, notSeen: null, leftOut: false, kept: null })
    expect(calls()).toHaveLength(1)
  })

  test('what the machine cannot answer has its state and leaves the last look; what it answers otherwise is not taken', async () => {
    await looked()
    const seen = async (answer: () => unknown) => {
      runner.onCall('codeGraph:unused', answer as never)
      return looked()
    }
    expect(await seen(() => ({ state: 'building', current: 3, total: 9 }))).toEqual({ state: 'building', current: 3, total: 9 })
    expect(await seen(() => ({ state: 'building', phase: 'looking', current: 0, total: 0 }))).toEqual({ state: 'looking' })
    expect(await seen(() => ({ state: 'failed', code: 'too_large' }))).toEqual({ state: 'no_graph', reason: 'too_large' })
    expect(await seen(() => ({ state: 'error', code: 'timeout' }))).toEqual({ state: 'unavailable', reason: 'timeout' })
    expect(await seen(() => { throw new RunnerCallError('timeout', 'made up') })).toEqual({ state: 'unavailable', reason: 'timeout' })
    world.w.clock.now += 61_000
    for (const odd of [null, 'yes', {}, { ...answered(), foundTotal: -1 }, { state: 'answered' }]) expect(await seen(() => odd)).toEqual({ state: 'unavailable', reason: 'no_answer' })
    expect((await page('?view=candidate')).total).toBe(5)
    // one entry that does not read is left out, and a file outside of the repository is none
    const [first] = answered().found
    expect(await seen(() => answered({ found: [{ ...first!, file: '../../etc/passwd' }, { name: 7 } as never, first!], foundTotal: 3 }))).toMatchObject({ found: 3 })
    expect(names(await page('?view=candidate'))).toEqual(['neverWired'])
  })
})

describe('lists of what production called', () => {
  test('a program that ran once in the period is used; one that did not run is probably unused, and a run leaves its file out', async () => {
    await looked()
    const list = await imported(PROGRAMS)
    expect(list).toMatchObject({ name: 'Mainframe, production', kind: 'programs', format: 'table', ...YEAR(), short: false, entries: 4, seen: 3, matched: null, importedBy: { id: P.editor.userId } })
    const seen = await page()
    // TAXCALC is of no code here
    expect(seen.lists).toMatchObject([{ id: list.id, matched: 3 }])
    expect(seen).toMatchObject({ counts: { probably_unused: 1, candidate: 3, not_seen: 0, used: 2, kept: 0 }, leftOut: { files: 1, lines: 40 }, short: false })
    expect(seen.items).toMatchObject([{ name: 'OLDPROG', class: 'probably_unused', why: 'nothing_uses', notSeen: { ...YEAR(), short: false }, leftOut: true }])
    expect((await page('?view=used')).items).toMatchObject([{ name: 'PAYROLL', seen: { calls: 365, list: 'Mainframe, production' } }, { name: 'YEAREND', why: 'nothing_uses', seen: { calls: 1, list: 'Mainframe, production' }, notSeen: null }])
    expect(await audits('specs.usage_list.imported')).toEqual([{ project_id: world.project, list_id: list.id, kind: 'programs', names: 4, called: 3, dropped: 0, days: expect.any(Number) }])
  })

  test('a list that was there before the look counts as much', async () => {
    await imported(PROGRAMS)
    await looked()
    expect(names(await page())).toEqual(['OLDPROG'])
    // another look finds the same again
    await looked()
    expect(await page()).toMatchObject({ counts: { probably_unused: 1, used: 2 }, lists: [{ matched: 3 }] })
  })

  test('a period of 30 days is short: the list says so, and so does what rests on it', async () => {
    await looked()
    expect(await imported(PROGRAMS, { from: day(-30), to: day(-1) })).toMatchObject({ short: true })
    expect(await page()).toMatchObject({ short: true, items: [{ name: 'OLDPROG', notSeen: { from: day(-30), to: day(-1), short: true } }] })
  })

  test('a short period of what a run reads all the same says nothing of what is left out', async () => {
    await looked()
    await imported(PROGRAMS)
    await imported(ROUTES, { kind: 'routes', name: 'Gateway', from: day(-30), to: day(-1) })
    const answer = await page()
    expect(answer).toMatchObject({ short: false, leftOut: { files: 1 } })
    expect(answer.items).toContainEqual(expect.objectContaining({ name: 'POST /reports/old', leftOut: false, notSeen: { from: day(-30), to: day(-1), short: true } }))
  })

  test('addresses, routines and coverage, each for its own sort of code', async () => {
    await looked()
    await imported(ROUTES, { kind: 'routes', name: 'Gateway' })
    // no one asked for POST /reports/old; the addresses of customers are nowhere
    expect((await page()).items).toMatchObject([{ name: 'POST /reports/old', why: 'started_outside', runs: { name: 'oldReport', file: 'api/orders.ts' }, leftOut: false }])
    expect(JSON.stringify(await world.w.t.admin`select entries from usage_lists`)).not.toMatch(/4711|jane|8f14e45f|token/)
    await imported(ROUTINES, { kind: 'routines', name: 'Database' })
    expect(await page()).toMatchObject({ counts: { probably_unused: 3, candidate: 3, used: 2 } })
    expect(names(await page('?search=db'))).toEqual(['CLEAN_UP', 'OLD_API.NEVER_CALLED'])
    // the coverage has the handler of the route, which did not run, and nothing of neverWired
    const { lists } = await page()
    good(await app.call(P.editor, 'DELETE', unusedPath(`/lists/${lists.find((l) => l.name === 'Gateway')!.id}`)), 204)
    await imported(LCOV, { kind: 'coverage', name: 'Coverage' })
    expect(await page('?view=probably_unused&search=reports')).toMatchObject({ total: 1, items: [{ name: 'POST /reports/old', notSeen: { short: false } }] })
    expect((await page('?view=used')).items.map((i) => i.name)).toEqual(['GET /orders/:id', 'RUN_JOBS'])
  })

  test('a check says what the file holds and stores nothing', async () => {
    const res = good(await app.call(P.editor, 'POST', unusedPath('/lists/check'), { file: listFile(ROUTES) }))
    expect(res.body).toEqual({
      format: 'table', sheets: [], sheet: null, kind: 'routes', entries: 3, seen: 3, dropped: 0, from: null, to: null,
      sample: [{ name: 'GET /api/orders/{…}', file: null, calls: 1_235 }, { name: 'POST /api/orders/new', file: null, calls: 7 }, { name: 'GET /customers/{…}/orders', file: null, calls: 3 }],
    })
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect((await page()).lists).toEqual([])
  })

  test('is refused with the reason, and stores nothing', async () => {
    const cases: Array<[(typeof USAGE_LIST_REFUSALS)[number], string, Record<string, unknown>?]> = [
      ['no_calls', 'Program,Owner\nA,B\n'], ['no_name', 'Colour,Calls\nred,1\n'], ['calls_unread', 'Program,Runs\nA,often\n'], ['empty', 'Program,Runs\n'], ['unreadable', '<html></html>'],
      ['other_kind', PROGRAMS, { kind: 'coverage' }], ['other_kind', LCOV], ['period', PROGRAMS, { from: day(-1), to: day(-2) }], ['future', PROGRAMS, { to: day(3) }],
    ]
    for (const [reason, content, over] of cases) expect([reason, errorOf(await importList(P.editor, content, over))]).toEqual([reason, [422, 'usage_list_refused', reason]])
    expect(detailsOf(await importList(P.editor, 'Program,Runs\nA,often\n'))).toEqual({ reason: 'calls_unread', rows: [2], count: 1 })
    expect((await importList(P.editor, PROGRAMS, { name: ' ' })).status).toBe(400)
    expect((await page()).lists).toEqual([])
  })

  test('removing one takes back what it said; the same request twice makes one list', async () => {
    await looked()
    const headers = { 'idempotency-key': crypto.randomUUID() }
    const [one, two] = [await app.call(P.editor, 'POST', unusedPath('/lists'), listBody(PROGRAMS), headers), await app.call(P.editor, 'POST', unusedPath('/lists'), listBody(PROGRAMS), headers)]
    expect([one.status, two.status, one.body.id === two.body.id]).toEqual([201, 201, true])
    good(await app.call(P.editor, 'DELETE', unusedPath(`/lists/${one.body.id}`)), 204)
    expect(await page()).toMatchObject({ lists: [], counts: { probably_unused: 0, candidate: 5, used: 0 } })
    expect((await app.call(P.editor, 'DELETE', unusedPath(`/lists/${one.body.id}`))).status).toBe(404)
    expect((await audits('specs.usage_list.removed')).at(-1)).toEqual({ project_id: world.project, list_id: one.body.id })
  })
})

describe('putting back', () => {
  const OLDPROG = { file: 'cobol/OLDPROG.cbl', name: 'OLDPROG' }

  test('is taken by the next run again, also after another look, until somebody takes it back', async () => {
    await looked()
    await imported(PROGRAMS)
    good(await keep(P.editor, OLDPROG), 204)
    good(await keep(P.editor, OLDPROG), 204)
    await looked()
    expect(await page()).toMatchObject({ counts: { probably_unused: 0, kept: 1 }, leftOut: { files: 0, lines: 0 }, items: [] })
    expect((await page('?view=kept')).items).toMatchObject([{ name: 'OLDPROG', class: 'probably_unused', leftOut: false, kept: { by: { id: P.editor.userId } } }])
    good(await keep(P.editor, { ...OLDPROG, kept: false }), 204)
    good(await keep(P.editor, { ...OLDPROG, kept: false }), 204)
    expect(await page()).toMatchObject({ counts: { probably_unused: 1, kept: 0 }, leftOut: { files: 1 } })
    // what changed nothing is no event
    expect((await audits('specs.unused_code.marked')).map((d) => d.kept)).toEqual([true, false])
  })

  test('needs a piece of code that the last look found', async () => {
    expect((await keep(P.editor, OLDPROG)).status).toBe(404)
    await looked()
    expect((await keep(P.editor, { ...OLDPROG, name: 'OTHER' })).status).toBe(404)
    expect((await keep(P.editor, { ...OLDPROG, in: 'X' })).status).toBe(404)
  })
})

describe('the agent', () => {
  const turnOf = (who: Parameters<typeof world.turnOf>[0], via = app) => world.turnOf(who, { via })
  const dayBefore = () => world.w.t.admin`update unused_code_looks set looked_at = looked_at - interval '25 hours'`
  const unusedOf = async (turn: Awaited<ReturnType<typeof world.turnOf>>, args: Record<string, unknown> = { unused: true }) => {
    const answer = await turn.call('get_code_coverage', { project: 'SHO', ...args })
    expect(world.refusal(answer)).toBeNull()
    return { unused: answer.structuredContent!.unused, text: world.textOf(answer) }
  }

  test('looks once for an editor, then answers from what is known: what a run leaves out, and what is not confirmed', async () => {
    const turn = await turnOf(P.editor)
    const first = await unusedOf(turn)
    expect(first.unused.repositories).toMatchObject([{ repository: repositoryName, state: 'known', lists: 0, filesTotal: 0, unconfirmedTotal: 5 }])
    expect(calls()).toHaveLength(1)
    await imported(PROGRAMS)
    const { unused, text } = await unusedOf(turn)
    expect(calls()).toHaveLength(1)
    expect(unused.repositories[0]).toMatchObject({ files: [{ path: 'cobol/OLDPROG.cbl', names: ['OLDPROG'] }], filesTotal: 1, period: { ...YEAR(), short: false }, kept: 0 })
    expect(text).toContain('`cobol/OLDPROG.cbl` (40 lines): `OLDPROG`')
    expect(text).toContain(unused.url)
    expect(unused.url).toEndWith('/specs/SHO/unused-code')
    // a person puts it back, and the next answer has it no more
    good(await keep(P.editor, { file: 'cobol/OLDPROG.cbl', name: 'OLDPROG' }), 204)
    expect((await unusedOf(turn)).unused.repositories[0]).toMatchObject({ filesTotal: 0, kept: 1 })
    // a look of more than a day ago is made again
    await dayBefore()
    await unusedOf(turn)
    expect(calls()).toHaveLength(2)
  })

  test('says nothing of it unless asked, never looks for a viewer, and has nothing while the switch is off', async () => {
    const viewer = await turnOf(P.viewer)
    expect((await unusedOf(viewer, {})).unused).toBeUndefined()
    const { unused, text } = await unusedOf(viewer)
    expect(unused.repositories).toMatchObject([{ state: 'not_looked', commit: null, files: [] }])
    expect(text).toContain('nobody looked for such code yet')
    expect(calls()).toHaveLength(0)
    await looked()
    expect((await unusedOf(viewer)).unused.repositories).toMatchObject([{ state: 'known', unconfirmedTotal: 5 }])
    await world.switchedOff('specs.unused_code', async () => {
      const off = await unusedOf(await turnOf(P.editor, world.app))
      expect(off.unused).toBeUndefined()
      expect(off.text).not.toContain('never used')
    })
  })

  test('a machine that does not answer is said, and the last look stays', async () => {
    runner.onCall('codeGraph:unused', () => ({ state: 'building', current: 1, total: 2 }))
    const turn = await turnOf(P.editor)
    expect((await unusedOf(turn)).unused.repositories).toMatchObject([{ state: 'building' }])
    runner.onCall('codeGraph:unused', () => answered())
    await looked()
    await dayBefore()
    runner.onCall('codeGraph:unused', () => { throw new RunnerCallError('timeout', 'made up') })
    expect((await unusedOf(turn)).unused.repositories).toMatchObject([{ state: 'known', unconfirmedTotal: 5 }])
  })
})

describe('who', () => {
  test('sees the project reads it; who edits its documents does the rest', async () => {
    await looked()
    const list = await imported(PROGRAMS)
    expect((await page('', P.viewer)).allowed).toEqual([])
    expect((await page('', P.editor)).allowed).toEqual(['look', 'import', 'keep'])
    const people = [P.viewer, P.stranger, P.outsider, null] as const
    const each = async (run: (who: (typeof people)[number]) => Promise<{ status: number }>) => Promise.all(people.map(async (who) => (await run(who)).status))
    expect(await each((who) => app.call(who, 'GET', unusedPath()))).toEqual([200, 404, 404, 401])
    for (const run of [
      (who: (typeof people)[number]) => look(who),
      (who: (typeof people)[number]) => importList(who, PROGRAMS),
      (who: (typeof people)[number]) => app.call(who, 'POST', unusedPath('/lists/check'), { file: listFile(PROGRAMS) }),
      (who: (typeof people)[number]) => app.call(who, 'DELETE', unusedPath(`/lists/${list.id}`)),
      (who: (typeof people)[number]) => app.call(who, 'PUT', unusedPath('/kept'), { repository: connection, file: 'cobol/OLDPROG.cbl', name: 'OLDPROG', in: null, kept: true }),
    ]) expect(await each(run)).toEqual([403, 404, 404, 401])
    expect((await page()).lists).toHaveLength(1)
  })

  test('a repository or a list of another project is not found', async () => {
    const elsewhere = await connect(world.other)
    await looked()
    const list = await imported(PROGRAMS)
    expect((await look(P.owner, elsewhere.id)).status).toBe(404)
    expect((await app.call(P.owner, 'GET', unusedPath(`?repository=${elsewhere.id}`))).status).toBe(404)
    expect((await app.call(P.owner, 'DELETE', unusedPath(`/lists/${list.id}`, world.other))).status).toBe(404)
    expect((await app.call(P.owner, 'GET', unusedPath('', world.other))).body).toMatchObject({ repository: { id: elsewhere.id }, look: null, lists: [] })
    expect((await app.call(P.outsider, 'GET', unusedPath('', world.project, world.c.orgB.id))).status).toBe(404)
  })

  test('the switch: nobody reads or changes anything, and what is there stays', async () => {
    await looked()
    await imported(PROGRAMS)
    await world.switchedOff('specs.unused_code', async () => {
      for (const [method, path, body] of [['GET', ''], ['POST', '/look', { repository: connection }], ['POST', '/lists', listBody(PROGRAMS)]] as const) expect(errorOf(await world.app.call(P.owner, method, unusedPath(path), body))).toEqual([403, 'feature_disabled', 'specs.unused_code'])
    })
    expect(await page()).toMatchObject({ counts: { probably_unused: 1 }, lists: [{ matched: 3 }] })
  })
})

describe('limits', () => {
  test('thirty looks a minute for each person: the page asks every five seconds while the machine starts', async () => {
    world.w.clock.now += 600_000
    const answers = await Promise.all(Array.from({ length: 31 }, () => look()))
    expect(answers.map((r) => r.status).sort()).toEqual([...Array<number>(30).fill(200), 429])
    expect((await look(P.owner)).status).toBe(200)
  })

  test('a hundred lists of a project', async () => {
    await world.w.t.admin`
      insert into usage_lists (id, org_id, project_id, name, kind, format, first_day, last_day, entries, entry_count, seen_count, imported_at)
      select gen_random_uuid(), ${world.A}, ${world.project}, 'List ' || n, 'programs', 'table', '2026-01-01', '2026-01-31', '[["OLDPROG", null, 0]]', 1, 0, now() from generate_series(1, ${UNUSED_CODE_LIMITS.lists}) n`
    expect(detailsOf(await importList(P.editor, PROGRAMS))).toEqual({ limit: 'usage_lists_per_project', max: 100 })
    // (the editor's looks of the test before still count)
    await looked(P.owner)
    // YEAREND is in none of these lists of programs
    expect((await page()).items).toMatchObject(['OLDPROG', 'YEAREND'].map((name) => ({ name, notSeen: { from: '2026-01-01', to: '2026-01-31', short: true } })))
  })
})
