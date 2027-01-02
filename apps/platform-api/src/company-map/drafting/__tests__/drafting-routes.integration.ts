/**
 * DRF-1 (#2446): who sees a draft of the company map, and what each of them may do with it. Its texts name the tables of every source of the run, so for somebody who may not ask one of them it is
 * not there, and nothing says that it is.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { CompanyMapDraftRun, MAP_DRAFT_LIMITS, MAP_DRAFT_ROUTES } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import { readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { withOnly } from '../../../../test/helpers/own-role.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { openSources } from '../../access.ts'
import { listEntries } from '../../store.ts'
import { draftRunsView, draftRunView } from '../view.ts'
import { type DraftWorld, draftWorld, MODEL } from './draft-world.ts'
import { addPaper } from './papers-world.ts'

let w: DraftWorld
beforeAll(async () => { w = await draftWorld() }, 120_000)
afterAll(async () => { await w?.close() }, 60_000)
afterEach(async () => { await w.empty(); w.w.clock.now += 120_000 })

const order = (over: object = {}) => ({ id: Bun.randomUUIDv7(), sources: ['crm', 'erp'], model: null, ...over })
const audits = async () => (await w.w.t.admin`select action, actor_id as by, target_id as run, details from audit_events where action in ('company_map.draft_started', 'company_map.draft_stopped', 'company_map.draft_answered') order by occurred_at, id`) as Array<{ action: string; by: string; run: string; details: Record<string, unknown> }>
/** Each address of a run that is there, and what it answers to this person. */
async function answersFor(who: Person, run: string, question: string): Promise<Record<string, number>> {
  const calls = { list: ['GET', ''], start: ['POST', '', order({ sources: ['crm'] })], get: ['GET', `/${run}`], answer: ['POST', `/${run}/answers`, { question, answer: '1' }], stop: ['POST', `/${run}/stop`, {}] } as const
  const all: Record<string, number> = {}
  for (const [name, [method, rest, body]] of Object.entries(calls)) all[name] = (await w.call(who, method, rest, body)).status
  return all
}

describe('who may do what with a draft', () => {
  test('a person of each role, and one of another company', async () => {
    const run = await w.start()
    await w.work(run.id)
    const question = (await w.get(run.id)).questions[0]!.id
    // whoever only reads the map hears nothing of drafts: an empty list, and no run
    expect(await answersFor(w.P.viewer, run.id, question)).toEqual({ list: 200, start: 403, get: 404, answer: 403, stop: 403 })
    expect(await w.list(w.P.viewer)).toEqual({ runs: [], next: null, start: null })
    expect(await answersFor(w.x.outsider, run.id, question)).toEqual({ list: 404, start: 404, get: 404, answer: 404, stop: 404 })
    // their own company knows nothing of it either
    for (const [method, rest, body] of [['GET', `/${run.id}`], ['POST', `/${run.id}/stop`, {}], ['POST', `/${run.id}/answers`, { question, answer: '1' }]] as const) expect([rest, (await w.call(w.x.outsider, method, rest, body, w.x.c.orgB.id)).status]).toEqual([rest, 404])
    // another editor and an admin go on with it: here both sources are taken, so a second one does not start
    expect(await answersFor(w.P.admin, run.id, question)).toEqual({ list: 200, start: 409, get: 200, answer: 200, stop: 200 })
    expect((await audits()).map(({ action, by }) => [action, by])).toEqual([['company_map.draft_started', w.P.editor.userId], ['company_map.draft_answered', w.P.admin.userId], ['company_map.draft_stopped', w.P.admin.userId]])
    expect(JSON.stringify(await audits())).not.toContain('KNA1')
  }, 60_000)

  test('an own role with one right each', async () => {
    const run = await w.start()
    await w.work(run.id)
    const question = (await w.get(run.id)).questions[0]!.id
    const only = (rights: string[]) => withOnly(w.w, w.A, w.P.viewer.userId, rights, () => answersFor(w.P.viewer, run.id, question))
    expect(await only(['company_map.read'])).toEqual({ list: 200, start: 403, get: 404, answer: 403, stop: 403 })
    // without the right to ask a source there is no run over one
    expect(await only(['company_map.read', 'company_map.write'])).toEqual({ list: 200, start: 403, get: 404, answer: 404, stop: 404 })
    expect(await only(['company_map.read', 'data.ask'])).toEqual({ list: 200, start: 403, get: 404, answer: 403, stop: 403 })
    // who approves sees what there is to decide, and starts nothing
    expect(await only(['company_map.read', 'company_map.approve', 'data.ask'])).toEqual({ list: 200, start: 403, get: 200, answer: 403, stop: 403 })
    expect(await only(['company_map.read', 'company_map.write', 'data.ask'])).toEqual({ list: 200, start: 409, get: 200, answer: 200, stop: 200 })
  }, 60_000)

  test('the list of the entries shows what one draft wrote, or one group of it, and nothing of a draft that is not for this person', async () => {
    const run = await w.start()
    await w.work(run.id)
    const of = async (who: typeof w.P.editor, query: string) => {
      const { status, body } = await w.app.call(who, 'GET', `/api/v1/orgs/${w.A}/company-map?${query}`)
      return status === 200 ? { total: body.total, entries: body.entries.map(({ kind, id }: { kind: string; id: string }) => `${kind}/${id}`).sort() } : status
    }
    const { groups } = await w.get(run.id)
    const all = groups.flatMap(({ entries }) => entries.map(({ kind, id }) => `${kind}/${id}`)).sort()
    expect(all.length).toBe(11)
    expect(await of(w.P.editor, `draft=${run.id}`)).toEqual({ total: 11, entries: all })
    for (const { id, entries } of groups) expect(await of(w.P.editor, `draft=${run.id}&group=${encodeURIComponent(id)}`)).toMatchObject({ total: entries.length, entries: entries.map((one) => `${one.kind}/${one.id}`).sort() })
    const nothing = { total: 0, entries: [] }
    expect([await of(w.P.editor, `draft=${run.id}&group=nothing`), await of(w.P.editor, `draft=${Bun.randomUUIDv7()}`), await of(w.P.editor, 'draft=mine')]).toEqual([nothing, nothing, 400])
    // a reader has no drafts at all, and somebody who may not ask the ERP does not learn which entries of the CRM came with it
    expect(await of(w.P.viewer, `draft=${run.id}`)).toEqual(nothing)
    await w.x.change(w.erp.id, { audience: { of: 'people', people: [w.P.admin.userId] } } as never)
    try { expect(await of(w.P.editor, `draft=${run.id}`)).toEqual(nothing) } finally { await w.x.change(w.erp.id, { audience: { of: 'everyone', people: [] } } as never) }
  }, 60_000)

  test('somebody for whom one of its sources is closed: no list, no run, no question and no count says that there is one', async () => {
    const run = await w.start()
    await w.work(run.id)
    await w.x.change(w.erp.id, { audience: { of: 'people', people: [w.P.admin.userId] } } as never)
    try {
      const list = await w.list(w.P.editor)
      expect(list.runs).toEqual([])
      expect(list.start!.sources.map(({ key }) => key)).toEqual(['crm'])
      expect(await answersFor(w.P.editor, run.id, Bun.randomUUIDv7())).toMatchObject({ get: 404, answer: 404, stop: 404 })
      const refused = await w.call(w.P.editor, 'POST', '', order())
      expect([refused.status, refused.body.error.details]).toEqual([400, [{ path: 'body.sources.1', message: 'There is no such source, or you may not ask it.' }]])
      const unknown = await w.call(w.P.editor, 'POST', '', order({ sources: ['crm', 'nothing'] }))
      expect(unknown.body.error.details).toEqual(refused.body.error.details)
      // what they may see is in the map: nothing that names the closed source
      expect((await w.list(w.P.admin)).runs.map(({ id }) => id)).toEqual([run.id])
      // and the run itself does not go on in the name of somebody who may not ask
      await w.answer(run.id, (await w.get(run.id, w.P.admin)).questions[0]!.id, '1', w.P.admin)
      expect(await w.work(run.id)).toBe('failed')
      expect(await w.get(run.id, w.P.admin)).toMatchObject({ state: 'failed', why: 'no_right' })
    } finally { await w.x.change(w.erp.id, { audience: { of: 'everyone', people: [] } } as never) }
  }, 60_000)

  test('a draft is for people who are signed in: no address takes a token, whatever it may do, or nobody', async () => {
    const run = await w.start()
    const scopes = ['company_map:read', 'company_map:write', 'data:read']
    const tokens = [await mintToken(w.w, w.A, w.P.editor, scopes), await mintToken(w.w, w.A, w.P.editor, scopes, { service: 'admin' }), await mintToken(w.w, w.A, w.P.editor, ['org:read'])]
    for (const [method, rest, body] of [['GET', ''], ['POST', '', order({ sources: ['crm'] })], ['GET', `/${run.id}`], ['POST', `/${run.id}/stop`, {}], ['POST', `/${run.id}/answers`, { question: Bun.randomUUIDv7(), answer: '1' }]] as const) {
      for (const token of tokens) { const { status, body: said } = await callWith(w.app, token, method, w.at(rest), body); expect([method, rest, status, said.error.details]).toEqual([method, rest, 401, { reason: 'session_only' }]) }
      expect([method, rest, (await w.app.request(w.at(rest), { method, headers: { 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) })).status]).toEqual([method, rest, 401])
    }
    expect((await w.get(run.id)).state).toBe('waiting')
  }, 60_000)
})

describe('what somebody sends', () => {
  test('that no run can begin with is refused with its place, and nothing starts', async () => {
    const wrong: Array<[object, string]> = [
      [{ sources: [] }, 'sources'], [{ sources: ['crm', 'crm'] }, 'sources'], [{ sources: Array.from({ length: MAP_DRAFT_LIMITS.sources + 1 }, (_, at) => `s${at}`) }, 'sources'], [{ id: 'mine' }, 'id'], [{ mostUsd: -1 }, 'mostUsd'], [{ mostUsd: MAP_DRAFT_LIMITS.mostUsd + 1 }, 'mostUsd'],
      [{ areas: ['Sales', 'sales'] }, 'areas'], [{ areas: [''] }, 'areas.0'], [{ model: 'nobody-has-this' }, 'model'], [{ approve: true }, ''],
    ]
    for (const [over, path] of wrong) {
      const { status, body } = await w.call(w.P.editor, 'POST', '', order(over))
      expect([over, status, body.error.code]).toEqual([over, 400, 'validation_failed'])
      expect([over, (body.error.details as Array<{ path: string }>)[0]!.path.startsWith(path === '' ? 'body' : `body.${path}`)]).toEqual([over, true])
    }
    expect((await w.list()).runs).toEqual([])
  }, 60_000)

  test('twice: one run, one answer, one end', async () => {
    const before = (await audits()).length
    const body = order()
    const both = await Promise.all([w.call(w.P.editor, 'POST', '', body), w.call(w.P.editor, 'POST', '', body)])
    expect(both.map(({ status }) => status)).toEqual([200, 200])
    expect((await w.list()).runs.length).toBe(1)
    await w.work(body.id)
    const question = (await w.get(body.id)).questions[0]!.id
    const answers = await Promise.all([w.answer(body.id, question, '1'), w.answer(body.id, question, '1')])
    expect(answers.map(({ status }) => status)).toEqual([200, 200])
    // another person with another answer a moment later
    const other = await w.answer(body.id, question, '2', w.P.admin)
    expect([other.status, other.body.error.details.reason]).toEqual([409, 'answered'])
    expect((await w.answer(body.id, Bun.randomUUIDv7(), '1')).status).toBe(404)
    for (const answer of ['3', 'KNA1', '']) expect([answer, (await w.answer(body.id, question, answer)).status]).toEqual([answer, 400])
    const ends = await Promise.all([w.stop(body.id), w.stop(body.id)])
    expect(ends.map(({ status, body: run }) => [status, CompanyMapDraftRun.parse(run).state])).toEqual([[200, 'stopped'], [200, 'stopped']])
    expect((await w.answer(body.id, question, '2', w.P.admin)).status).toBe(409)
    expect((await audits()).slice(before).map(({ action }) => action)).toEqual(['company_map.draft_started', 'company_map.draft_answered', 'company_map.draft_stopped'])
  }, 60_000)

  test('with two people who start at the same moment over the same source, one of them begins', async () => {
    const both = await Promise.all([w.call(w.P.editor, 'POST', '', order()), w.call(w.P.admin, 'POST', '', order({ sources: ['erp'] }))])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
  }, 30_000)
})

test('the list comes in pages, newest first, and its choice names what a run can begin with', async () => {
  const ids: string[] = []
  for (let at = 0; at < MAP_DRAFT_LIMITS.page + 3; at++) { const { id } = await w.start({ sources: ['crm'] }); await w.stop(id); ids.unshift(id); w.w.clock.now += 20_000 }
  const first = await w.list()
  expect(first.runs.map(({ id }) => id)).toEqual(ids.slice(0, MAP_DRAFT_LIMITS.page))
  expect(first.start).toMatchObject({ sources: [{ key: 'crm', name: 'CRM', tables: 6, inMap: 0, isReady: true, isTaken: false }, { key: 'erp', name: 'ERP', tables: 5 }], areas: [], models: [{ id: MODEL, isPriced: true }] })
  const second = await w.ok<{ runs: Array<{ id: string }>; next: string | null; start: unknown }>(w.call(w.P.editor, 'GET', `?before=${first.next}`))
  expect([second.runs.map(({ id }) => id), second.next, second.start]).toEqual([ids.slice(MAP_DRAFT_LIMITS.page), null, null])
}, 90_000)

// PostgreSQL takes what it does not know yet for very little, and joins it by going through all of it for each entry: half a second for a draft of 1,000. Here it has no other way to join
test('a draft of 5,000 entries in an organisation that is new: the run, the list of the runs and the entries of a group are there in one pass', async () => {
  const run = await w.start({ sources: ['crm'] })
  await w.stop(run.id)
  await w.ok(w.app.call(w.P.editor, 'POST', `/api/v1/orgs/${w.A}/company-map/drafts`, { from: 'a-test', entries: [{ kind: 'word', content: { id: 'parcel', title: 'Parcel', description: 'What goes to a customer.', source: { kind: 'person', ref: 'Olivia' } } }] }))
  await w.w.t.admin`
    insert into company_map_entries (org_id, kind, entry_id, state, revision, content, digest, about, counts_from, title, owner, area, risk, rank, alone, sources, words, names, own, needs, needs_before, changed, updated_at)
    select org_id, kind, entry_id || '-' || n, state, revision, content, digest, about, counts_from, title || ' ' || lpad(n::text, 4, '0'), owner, area, risk, rank, alone, sources, words, names, own, needs, needs_before, changed, updated_at
    from company_map_entries, generate_series(1, 5000) n where org_id = ${w.A} and kind = 'word' and entry_id = 'parcel'`
  await w.w.t.admin`
    insert into company_draft_entries (org_id, run_id, kind, entry_id, part, title, place, written_at)
    select ${w.A}, ${run.id}, 'word', 'parcel-' || n, 'paper ' || n % 2, 'Words', n % 2, now() from generate_series(1, 5000) n`
  const viewer = { userId: w.P.editor.userId, standing: { role: 'editor' as const }, isPerson: true }
  const { all, runs, group, ms } = await w.env.db.withOrg(w.A, async (tx) => {
    await tx.named('test.joins')`select set_config('enable_hashjoin', 'off', true), set_config('enable_mergejoin', 'off', true)`
    const started = performance.now()
    const all = await draftRunView(tx, viewer, run.id)
    const runs = await draftRunsView(w.env, tx, viewer, null)
    const group = await listEntries(tx, viewer, await openSources(tx, viewer), { states: ['draft'], kind: null, risk: null, owner: null, area: null, source: null, search: '', draft: { id: run.id, group: 'paper 1' } }, null, 50)
    return { all, runs, group, ms: performance.now() - started }
  })
  expect(ms).toBeLessThan(1_000)
  expect([all.drafts, all.openDrafts, runs.runs.find(({ id }) => id === run.id)?.drafts, group.facets.total]).toEqual([5_000, 5_000, 5_000, 2_500])
  // the page shows so many of them, the first group first and each in the order of its name
  expect(all.groups.map(({ id, entries }) => [id, entries.length, entries[0]!.title, entries.at(-1)!.title])).toEqual([['paper 0', MAP_DRAFT_LIMITS.entries, 'Parcel 0002', 'Parcel 4000']])
}, 60_000)

test('what a draft can read: each person finds the files, folders and sources that they may open, and can begin with no other', async () => {
  const sql = w.w.t.admin
  const folders = { open: Bun.randomUUIDv7(), closed: Bun.randomUUIDv7() }
  await sql`insert into knowledge_folders (id, org_id, project_id, name, created_by) values (${folders.open}, ${w.A}, null, 'Sales papers', ${w.P.owner.userId}), (${folders.closed}, ${w.A}, null, 'Plans of the board', ${w.P.owner.userId})`
  const open = await addPaper(w, { name: 'Sales handbook.md', text: 'A customer is who has paid.', folderId: folders.open })
  const closed = await addPaper(w, { name: 'Sales of the company.md', text: 'We sell it in May.', folderId: folders.closed })
  await readByOnly(sql, { orgId: w.A, projectId: null, fileId: closed, people: [w.P.owner.userId] })
  const choices = async (who: Person, search?: string) => (await w.ok<{ choices: Array<{ kind: string; id: string; name: string; files: number | null }> }>(w.call(who, 'GET', `/../draft-papers${search === undefined ? '' : `?search=${encodeURIComponent(search)}`}`))).choices
  const named = async (who: Person, search?: string) => (await choices(who, search)).map(({ kind, name, files }) => [kind, name, files])
  expect(await named(w.P.editor)).toEqual([['folder', 'Sales papers', 1], ['file', 'Sales handbook.md', null]])
  expect((await named(w.P.owner, 'sales')).sort()).toEqual([['file', 'Sales handbook.md', null], ['file', 'Sales of the company.md', null], ['folder', 'Sales papers', 1]])
  expect([await named(w.P.editor, 'of the company'), await named(w.P.editor, 'board'), await named(w.P.owner, 'board')]).toEqual([[], [], [['folder', 'Plans of the board', 1]]])
  // who may not write in the map, or is of another company, hears nothing
  expect([(await w.call(w.P.viewer, 'GET', '/../draft-papers')).status, (await w.call(w.x.outsider, 'GET', '/../draft-papers')).status]).toEqual([403, 404])
  // a draft with one that they may not open does not begin, and it is not said why
  const begin = (who: Person, kind: string, id: string) => w.call(who, 'POST', '', { id: Bun.randomUUIDv7(), sources: [], papers: [{ kind, id }], model: MODEL })
  for (const [kind, id] of [['file', closed], ['folder', folders.closed], ['source', folders.open], ['file', Bun.randomUUIDv7()]] as const) {
    const { status, text } = await begin(w.P.editor, kind, id)
    expect([kind, status, text.includes('There is no such document, or you may not open it.'), /board|of the company/i.test(text)]).toEqual([kind, 400, true, false])
  }
  expect((await begin(w.P.editor, 'file', open)).status).toBe(200)
  // without a model nobody reads them
  expect((await w.call(w.P.editor, 'POST', '', { id: Bun.randomUUIDv7(), sources: [], papers: [{ kind: 'file', id: open }], model: null })).status).toBe(400)
  await sql`delete from knowledge_files where id in (${open}, ${closed})`
  await sql`delete from knowledge_folders where id in (${folders.open}, ${folders.closed})`
}, 60_000)

test('every address of a draft is in this file', () => expect(Object.keys(MAP_DRAFT_ROUTES).sort()).toEqual(['companyMap.draftRuns.answer', 'companyMap.draftRuns.get', 'companyMap.draftRuns.list', 'companyMap.draftRuns.papers', 'companyMap.draftRuns.start', 'companyMap.draftRuns.stop']))
