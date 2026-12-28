/**
 * LNG-1.3 against PostgreSQL with pgvector: the search by meaning (retrieve.ts, the function `knowledge_search_meaning`)
 * through the REST route, the agent's snippets and the retriever, with a stand-in for the model that knows
 * some things by several names. The MCP tool: test/mcp.integration.ts. The real model: scripts/knowledge-search-eval.ts.
 *
 * - Rights: a passage nobody may read is never found, though its vector is the nearest of all: another organisation's,
 *   another project's, a deleted file's; by the comparison one by one and by the index.
 * - A small organisation beside one with 6,000 nearer passages finds its own.
 * - Without a vector in time, a model, pgvector or the switch the answer is the words', as before.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Tx } from '@nexgile/db'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import type { KnowledgeHit, KnowledgeSearchResult } from '@nexgile/platform-client'
import { fillMeaning, meaningOf, pretendMeaning, type PretendMeaning } from '../../../test/helpers/pretend-meaning.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { createProject, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../../specs/store.ts'
import { createAgentKnowledgeSearch } from '../agent-context.ts'
import { chunkMarkdown } from '../chunker.ts'
import { EmbedUnavailable } from '@nexgile/text-vectors/embedder'
import { vectorLiteral } from '../embed/fill.ts'
import { replaceChunks } from '../ingest.ts'
import { knowledgeRetrieverOf } from '../retrieve.ts'

setDefaultTimeout(60_000)
const vector = await serverHasVector()

let w: OrgsWorld
let c: TwoOrgContext
let model: PretendMeaning
/** The app with the model. */
let app: WorldApp
const projects = {} as Record<'A' | 'other' | 'B', string>

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'mean')
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const project = (side: 'A' | 'B', key: string) => {
    const by = c.members[side].owner
    return w.t.db.withOrg(orgOf(side), async (tx) => (await createProject(tx, sctx, { userId: by.userId, source: 'person' }, { name: key, key, description: '', visibility: 'private' })).id, { userId: by.userId })
  }
  projects.A = await project('A', 'MA')
  projects.other = await project('A', 'MO')
  projects.B = await project('B', 'MB')
}, 120_000)
afterAll(async () => {
  await w?.close()
})
beforeEach(async () => {
  await w.t.admin`delete from knowledge_files`
  model = pretendMeaning()
  app = w.app({ deps: { embedder: model } })
})

const orgOf = (side: 'A' | 'B') => (side === 'A' ? c.orgA : c.orgB).id
type Place = 'A' | 'other' | 'B' | 'orgA' | 'orgB'
async function aFile(place: Place, name: string, markdown: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  const orgId = orgOf(place === 'B' || place === 'orgB' ? 'B' : 'A')
  const projectId = place === 'orgA' || place === 'orgB' ? null : projects[place]
  await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status) values (${id}, ${orgId}, ${projectId}, ${name}, 'file', 'ready')`
  await w.t.db.withOrg(orgId, (tx) => replaceChunks(tx, { fileId: id, version: 1, projectId, chunks: chunkMarkdown(markdown) }))
  return id
}
/** The hits of the project's search as `<file> <match>`. */
async function search(q: string, options: { app?: WorldApp; who?: Pick<Person, 'cookie' | 'csrfToken'>; in?: 'A' | 'other' | 'B' } = {}): Promise<{ status: number; found: string[]; hits: KnowledgeHit[] }> {
  const at = options.in ?? 'A'
  const res = await (options.app ?? app).call(options.who ?? c.members[at === 'B' ? 'B' : 'A'].owner, 'GET', `/api/v1/orgs/${orgOf(at === 'B' ? 'B' : 'A')}/spec-projects/${projects[at]}/knowledge/search?${new URLSearchParams({ q, limit: '20' })}`)
  const hits = res.status === 200 ? (res.body as KnowledgeSearchResult).hits : []
  return { status: res.status, found: hits.map((h) => `${h.name} ${h.match ?? '-'}`), hits }
}
/** What the search answered from: the counter's values by result. */
const results = (a: WorldApp) => Object.fromEntries([...a.deps.metrics.registry.render().matchAll(/^knowledge_search_meaning_total\{route="rest",result="(\w+)"\} (\d+)$/gm)].map((m) => [m[1]!, Number(m[2])]))

const POLICY = '# Expenses\n\n## Ceiling\n\nWe reimburse at most 80 euros a night.'
const GERMAN = '# Kunden\n\n## Frist\n\nDie Erstattung erfolgt binnen 14 Tagen.'
const HOLIDAYS = '# Absence\n\n## Days\n\nEveryone has 25 days of annual leave.'

describe.skipIf(!vector)('the search by meaning', () => {
  test('finds what says the same in other words or another language, says so, and merges it with the words', async () => {
    await aFile('A', 'policy.md', POLICY)
    await aFile('orgA', 'kunden.md', GERMAN)
    await aFile('A', 'refunds.md', '# Refunds\n\nA refund needs a receipt.')
    await aFile('A', 'absence.md', HOLIDAYS)
    // by words alone while there is no vector yet
    expect((await search('refund')).found).toEqual(['refunds.md words'])
    expect(await fillMeaning(w, model)).toBe(4)
    const { found, hits } = await search('refund')
    expect(found[0]).toBe('refunds.md both')
    expect(found.slice(1).sort()).toEqual(['kunden.md meaning', 'policy.md meaning'])
    expect(hits.map((h) => h.score)).toEqual(hits.map((h) => h.score).toSorted((a, b) => b - a))
    expect(hits.find((h) => h.name === 'policy.md')).toMatchObject({ headingPath: ['Expenses', 'Ceiling'], snippet: 'We reimburse at most 80 euros a night.', projectId: projects.A })
    // a question none of whose words is anywhere
    expect((await search('How many vacation days are there?')).found).toEqual(['absence.md meaning'])
    // near to nothing
    expect((await search('chocolate cake recipe')).found).toEqual([])
    // a NUL, which PostgreSQL's text does not take
    expect((await search('vacation\0days')).found).toEqual(['absence.md meaning'])
    expect(await search('\0')).toMatchObject({ status: 200, found: [] })
  })

  test('a code comes first, also in a question; a phrase in quotes and an excluded word are asked by words alone', async () => {
    await aFile('A', 'errors.md', '# Errors\n\n## ERR-4711\n\nThe refund was larger than the payment.\n\n## ERR-4712\n\nThe refund came twice.')
    await aFile('A', 'policy.md', POLICY)
    await aFile('A', 'more.md', '# More\n\nMoney back is what a refund means.')
    await fillMeaning(w, model)
    const first = async (q: string) => (await search(q)).hits[0]?.headingPath.at(-1)
    expect(await first('What does ERR-4711 mean for a refund?')).toBe('ERR-4711')
    expect(await first('refund err-4712')).toBe('ERR-4712')
    model.questions.length = 0
    expect((await search('ERR-4711')).hits.map((h) => [h.headingPath.at(-1), h.match])).toEqual([['ERR-4711', undefined]])
    expect((await search('"money back"')).found).toEqual(['more.md -'])
    expect((await search('refund -payment -twice')).found).toEqual(['more.md -'])
    expect(model.questions).toEqual([])
  })

  test('a passage the person may not read is never found, though it is the nearest of all', async () => {
    await aFile('A', 'mine.md', '# A\n\n## B\n\nThe outage was short. A refund is due.')
    const nearest = '# Refund\n\nEvery refund is paid back.'
    for (const place of ['other', 'B', 'orgB'] as const) await aFile(place, `secret-${place}.md`, nearest)
    const gone = await aFile('A', 'gone.md', nearest)
    await fillMeaning(w, model)
    await w.t.admin`update knowledge_files set status = 'deleted' where id = ${gone}`
    // `mine.md` speaks of two things, so its vector is the farthest from the question's
    const direct = (exact: number) =>
      w.t.db.withOrg(orgOf('A'), async (tx) => (await tx.sql<{ name: string; similarity: number }>`select name, similarity::float8 as similarity from knowledge_search_meaning(${model.model}, ${vectorLiteral(meaningOf('refund'))}::real[], true, ${projects.A}::uuid, 50, 0::real, ${exact})`).map((r) => [r.name, Math.round(r.similarity * 100)]))
    // one by one, and by the index over all vectors
    expect(await direct(10_000)).toEqual([['mine.md', 71]])
    expect(await direct(0)).toEqual([['mine.md', 71]])
    // the person of the other organisation, by their own search: theirs alone
    expect((await search('refund', { in: 'B' })).found.sort()).toEqual(['secret-B.md both', 'secret-orgB.md both'])
    // a member without a role in the project: 404, and nobody of the other organisation gets in
    expect((await search('refund', { who: c.members.A.editor })).status).toBe(404)
    expect((await search('refund', { who: c.members.B.owner })).status).toBe(404)
    // B's transaction with A's project, and no organisation at all
    const foreign = async (tx: Tx): Promise<unknown[]> => tx.sql`select name from knowledge_search_meaning(${model.model}, ${vectorLiteral(meaningOf('refund'))}::real[], false, ${projects.A}::uuid, 50, 0::real)`
    expect(await w.t.db.withOrg(orgOf('B'), foreign)).toEqual([])
    expect(await w.t.db.withUser(c.members.A.owner.userId, foreign)).toEqual([])
  })

  test('a file of a list for named people is found by them alone, one by one and by the index, also in the way the release before asks', async () => {
    const [limited, open] = [await aFile('A', 'contract.md', '# Refund\n\nEvery refund is paid back.'), await aFile('A', 'open.md', '# A\n\nThe refund of an outage.')]
    const inside = await aFile('A', 'annex.md', '# Refund\n\nA refund within a day.')
    await w.t.admin`update knowledge_files set attached_to = ${limited} where id = ${inside}`
    await fillMeaning(w, model)
    const list = Bun.randomUUIDv7()
    await w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) values (${list}, ${orgOf('A')}, ${projects.A}, 'Contract', 'contract', true, ${`{${limited}}`}::uuid[])`
    await w.t.admin`insert into demand_list_members (org_id, list_id, user_id) values (${orgOf('A')}, ${list}, ${c.members.A.editor.userId})`
    const question = vectorLiteral(meaningOf('refund'))
    const names = (userId: string | undefined) =>
      w.t.db.withOrg(
        orgOf('A'),
        async (tx) => {
          const now = (exact: number) => tx.sql<{ name: string }>`select name from knowledge_search_meaning(${model.model}, ${question}::real[], true, ${projects.A}::uuid, 50, 0::real, '{}'::text[], null::text, ${exact})`
          const before = tx.sql<{ name: string }>`select name from knowledge_search_meaning(${model.model}, ${question}::real[], true, ${projects.A}::uuid, 50, 0::real, false)`
          return [await now(10_000), await now(0), await before].map((rows) => rows.map((r) => r.name).sort())
        },
        userId ? { userId } : {},
      )
    const all = ['annex.md', 'contract.md', 'open.md']
    expect(await names(c.members.A.owner.userId)).toEqual([['open.md'], ['open.md'], ['open.md']])
    expect(await names(c.members.A.editor.userId)).toEqual([all, all, all])
    // a job of the platform, for nobody by name
    expect(await names(undefined)).toEqual([all, all, all])
    expect((await search('refund')).hits.map((h) => h.fileId)).toEqual([open])
  })

  test('SRC-8: a file of a source for chosen projects is found in these alone, one by one and by the index, also in the way the release before asks', async () => {
    const shared = await aFile('orgA', 'shared.md', '# Refund\n\nEvery refund is paid back.')
    const inside = await aFile('orgA', 'annex.md', '# Refund\n\nA refund within a day.')
    await aFile('orgA', 'open.md', '# A\n\nThe refund of an outage.')
    const source = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_sources (id, org_id, kind, name, readers_rule, shared) values (${source}, ${orgOf('A')}, 'sharepoint', 'Finance library', 'everyone', true)`
    await w.t.admin`insert into knowledge_source_projects (org_id, source_id, project_id) values (${orgOf('A')}, ${source}, ${projects.A})`
    await w.t.admin`update knowledge_files set source_id = ${source}, external_id = 'shared' where id = ${shared}`
    await w.t.admin`update knowledge_files set attached_to = ${shared} where id = ${inside}`
    await fillMeaning(w, model)
    const question = vectorLiteral(meaningOf('refund'))
    const names = (projectId: string) =>
      w.t.db.withOrg(orgOf('A'), (tx) =>
        tx.readFilesAs({ userId: c.members.A.owner.userId }, async () => {
          const now = (exact: number) => tx.sql<{ name: string }>`select name from knowledge_search_meaning(${model.model}, ${question}::real[], true, ${projectId}::uuid, 50, 0::real, '{}'::text[], null::text, ${exact})`
          const before = tx.sql<{ name: string }>`select name from knowledge_search_meaning(${model.model}, ${question}::real[], true, ${projectId}::uuid, 50, 0::real, false)`
          return [await now(10_000), await now(0), await before].map((rows) => rows.map((r) => r.name).sort())
        }),
      )
    const all = ['annex.md', 'open.md', 'shared.md']
    expect(await names(projects.A)).toEqual([all, all, all])
    expect(await names(projects.other)).toEqual([['open.md'], ['open.md'], ['open.md']])
    expect((await search('refund')).hits.map((h) => h.name).sort()).toEqual(all)
    expect((await search('refund', { in: 'other' })).hits.map((h) => h.name)).toEqual(['open.md'])
    await w.t.admin`delete from knowledge_sources where id = ${source}`
  })

  test('a small organisation beside a large one, whose passages are all nearer, finds its own; so does a larger one by the index', async () => {
    const question = vectorLiteral(meaningOf('refund'))
    /** A file with `count` passages whose vectors speak of `about`, each a little different. */
    const many = async (place: 'A' | 'B', name: string, about: string, count: number) => {
      const id = await aFile(place, name, `# ${about}\n\nThe first one.`)
      await w.t.admin`
        insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text)
        select ${orgOf(place)}, ${id}, 1, ${projects[place]}, n, array[${about}::text], ${about}, ${about} || ' ' || n from generate_series(1, ${count}) n`
      await w.t.admin`
        insert into knowledge_chunk_vectors (chunk_id, org_id, model, embedding)
        select c.id, c.org_id, ${model.model}, array_cat((${vectorLiteral(meaningOf(about))}::real[])[1:200], (select array_agg((random() / 500)::real) from generate_series(1, 184) where c.id is not null))
        from knowledge_chunks c where c.file_id = ${id}`
      await w.t.admin`update knowledge_files set vectors_model = ${model.model} where id = ${id}`
      return id
    }
    await many('B', 'big.md', 'Refund', 6000)
    await aFile('A', 'small.md', '# A\n\nThe refund of an outage.')
    await fillMeaning(w, model)
    const near = (side: 'A' | 'B', exact: number, byIndex = false) =>
      w.t.db.withOrg(orgOf(side), async (tx) => {
        // the planner made to go through the index over all vectors
        if (byIndex) await tx.sql`select set_config('enable_sort', 'off', true), set_config('enable_seqscan', 'off', true), set_config('enable_bitmapscan', 'off', true)`
        return (await tx.sql<{ name: string }>`select name from knowledge_search_meaning(${model.model}, ${question}::real[], false, ${projects[side]}::uuid, 50, 0.5::real, ${exact})`).map((r) => r.name)
      })
    expect(await near('A', 10_000)).toEqual(['small.md'])
    // one by one means it, whatever the planner would rather do
    expect(await near('A', 10_000, true)).toEqual(['small.md'])
    expect(await near('B', 100, true)).toEqual(Array.from({ length: 50 }, () => 'big.md'))
    // the index goes on past the 6,000 nearer ones of the other organisation until it has 50 of this one
    await many('A', 'more.md', 'The refund of an outage', 400)
    await w.t.admin`analyze knowledge_chunks`
    await w.t.admin`analyze knowledge_chunk_vectors`
    const found = await near('A', 100, true)
    expect(found).toHaveLength(50)
    expect(new Set(found).isSubsetOf(new Set(['more.md', 'small.md']))).toBe(true)
  })

  test('another model finds nothing of the vectors of the one before, and all of it once they are computed', async () => {
    await aFile('A', 'policy.md', POLICY)
    await fillMeaning(w, model)
    expect((await search('refund')).found).toEqual(['policy.md meaning'])
    const next = pretendMeaning({ model: 'pretend-meaning@2:384' })
    const newer = w.app({ deps: { embedder: next } })
    expect((await search('refund', { app: newer })).found).toEqual([])
    expect((await search('reimburse', { app: newer })).found).toEqual(['policy.md words'])
    expect(await fillMeaning(w, next)).toBe(1)
    expect((await search('refund', { app: newer })).found).toEqual(['policy.md meaning'])
  })

  test('REG-2: a file that another one replaces comes last for people, and an agent does not get it', async () => {
    const names = ['absence 2024.md', 'absence 2025.md', 'absence 2026.md']
    const ids: string[] = []
    for (const [i, name] of names.entries()) ids.push(await aFile('A', name, `# Absence\n\n## Days\n\nEveryone has ${23 + i} days of annual leave.`))
    await fillMeaning(w, model)
    await w.t.admin`update knowledge_files set superseded_by = ${ids[1]!}, superseded_at = now() where id = ${ids[2]!}`
    const question = 'How many vacation days are there?'
    const { found, hits } = await search(question)
    expect(found.toSorted()).toEqual(names.map((n) => `${n} meaning`))
    expect(hits.at(-1)).toMatchObject({ fileId: ids[2], replacedBy: { id: ids[1], name: 'absence 2025.md' } })
    const agent = await w.t.db.withOrg(orgOf('A'), (tx) => knowledgeRetrieverOf(app.deps, 'agent').searchCounting(tx, { projectId: projects.A, viewerId: c.members.A.owner.userId, query: question }), { userId: c.members.A.owner.userId })
    expect(agent.hits.map((h) => h.name).toSorted()).toEqual(names.slice(0, 2))
    expect(agent.leftOut).toEqual({ replaced: 1, withdrawn: 0 })
  })

  test('with the switch off, answers are what they were: the same hits, scores and fields, and no question asked', async () => {
    await aFile('A', 'policy.md', POLICY)
    await aFile('A', 'refunds.md', '# Refunds\n\nA refund needs a receipt. Refund twice, refund thrice.')
    await aFile('orgA', 'other.md', '# Other\n\nThe refund of a deposit.')
    await fillMeaning(w, model)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.knowledge_meaning', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ deps: { embedder: model, flags } })
    // the service without a model: as before LNG-1
    const before = w.app({ deps: { embedder: null } })
    for (const q of ['refund', 'refund receipt', '"needs a receipt"', 'reimburse', 'refund -deposit']) {
      const now = await search(q, { app: off })
      expect(now.hits).toEqual((await search(q, { app: before })).hits)
      expect(now.hits.every((h) => !('match' in h))).toBe(true)
      expect(now.hits.length).toBeGreaterThan(0)
    }
    expect(model.questions).toEqual([])
    expect((await search('refund')).found).toHaveLength(3)
    flags.stop()
  })

  test('a slow or failed vector: the words answer, at once and without an error, and it is counted', async () => {
    await aFile('A', 'policy.md', POLICY)
    await aFile('A', 'refunds.md', '# Refunds\n\nA refund needs a receipt.')
    await fillMeaning(w, model)
    const before = (await search('refund', { app: w.app({ deps: { embedder: null } }) })).hits
    const slow = w.app({ deps: { embedder: pretendMeaning({ question: () => Bun.sleep(2000) }) } })
    const started = performance.now()
    const got = await search('refund', { app: slow })
    expect(performance.now() - started).toBeLessThan(1500)
    expect(got.hits).toEqual(before.map((h) => ({ ...h, match: 'words' as const })))
    expect(results(slow)).toEqual({ slow: 1 })
    const failing = w.app({ deps: { embedder: pretendMeaning({ question: () => Promise.reject(new EmbedUnavailable('the model could not be loaded')) }) } })
    expect((await search('refund', { app: failing })).found).toEqual(['refunds.md words'])
    expect(results(failing)).toEqual({ unavailable: 1 })
    await search('refund')
    expect(results(app)).toEqual({ used: 1 })
  })

  test('an error of the search in the database finds nothing and does not end the transaction', async () => {
    await aFile('A', 'policy.md', POLICY)
    await fillMeaning(w, model)
    const rows = await w.t.db.withOrg(orgOf('A'), async (tx) => {
      const nan = `{${Array.from({ length: 384 }, () => 'NaN').join()}}`
      const none = await tx.sql`select name from knowledge_search_meaning(${model.model}, ${nan}::real[], true, ${projects.A}::uuid, 50, 0::real)`
      const after = await tx.sql<{ name: string }>`select name from knowledge_search_meaning(${model.model}, ${vectorLiteral(meaningOf('refund'))}::real[], true, ${projects.A}::uuid, 50, 0::real)`
      return [none.length, after.map((r) => r.name)]
    })
    expect(rows).toEqual([0, ['policy.md']])
  })

  test("the agent's snippets: found by meaning, marked, those of linked files first; nothing leaves the service", async () => {
    const first = await aFile('A', 'policy.md', POLICY)
    const linked = await aFile('A', 'kunden.md', GERMAN)
    await fillMeaning(w, model)
    const docId = Bun.randomUUIDv7()
    const search = createAgentKnowledgeSearch({ retriever: knowledgeRetrieverOf(app.deps, 'agent'), enabled: () => true })
    const real = globalThis.fetch
    const asked: string[] = []
    globalThis.fetch = Object.assign((input: unknown) => (asked.push(String(input)), Promise.reject(new Error('the network is closed'))), { preconnect: real.preconnect }) as typeof fetch
    try {
      const got = await w.t.db.withOrg(orgOf('A'), (tx) => search(tx, { projectId: projects.A, viewerId: c.members.A.owner.userId, specName: 'Money back', title: 'Requirements', intro: 'How we "pay back" - or not.', documentId: docId }), { userId: c.members.A.owner.userId })
      expect(got.snippets.map((s) => [s.source, s.match]).sort()).toEqual([['kunden.md', 'meaning'], ['policy.md', 'meaning']])
      expect(got.used.map((u) => u.fileId).sort()).toEqual([first, linked].sort())
      const preferred = await w.t.db.withOrg(orgOf('A'), (tx) => knowledgeRetrieverOf(app.deps, 'agent').search(tx, { projectId: projects.A, viewerId: c.members.A.owner.userId, query: 'refund', match: 'any', preferFileIds: [linked] }), { userId: c.members.A.owner.userId })
      expect(preferred.map((h) => h.name)).toEqual(['kunden.md', 'policy.md'])
    } finally {
      globalThis.fetch = real
    }
    expect(asked).toEqual([])
  })

  test('is security definer with a fixed search_path, callable by the request role only', async () => {
    const [fn] = await w.t.admin`
      select p.prosecdef, p.proconfig, has_function_privilege('nexgile_app', p.oid, 'execute') as app, has_function_privilege('nexgile_system', p.oid, 'execute') as system,
        has_function_privilege('nexgile_backup', p.oid, 'execute') as backup from pg_proc p where p.proname = 'knowledge_search_meaning'`
    expect(fn).toMatchObject({ prosecdef: true, proconfig: ['search_path=pg_catalog, public'], app: true, system: false, backup: false })
  })

  // last: this database has no pgvector afterwards
  test('without pgvector the function finds nothing, the model is not asked, and the words answer as before', async () => {
    await aFile('A', 'policy.md', POLICY)
    await fillMeaning(w, model)
    await w.t.admin`drop extension vector cascade`
    const rows = await w.t.db.withOrg(orgOf('A'), (tx) => tx.sql`select name from knowledge_search_meaning(${model.model}, ${vectorLiteral(meaningOf('refund'))}::real[], true, ${projects.A}::uuid, 50, 0::real)`)
    expect(rows).toHaveLength(0)
    expect((await search('reimburse')).found).toEqual(['policy.md -'])
    expect((await search('refund')).found).toEqual([])
    expect(model.questions).toEqual([])
  })
})
