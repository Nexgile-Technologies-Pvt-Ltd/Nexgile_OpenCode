#!/usr/bin/env bun
/**
 * The knowledge search under load (SAG-02, non-functional): fills a database made by PLT-02's `createTestDatabase()`
 * with a throwaway organisation whose project holds `--files` ready knowledge files and `--chunks` chunks between
 * them (a tenth of the files the organisation's own), then runs `--queries` searches from a fixed word list through
 * `createPgKnowledgeRetriever` as a project Editor, as the REST route, the MCP tools and the agent jobs call it
 * (`withOrg`, the permission check, the full-text query), and prints p50, p95 and the largest time with the machine it
 * ran on. Exits 1 when the p95 is above the budget (150 ms). The database, with the organisation, is dropped at the
 * end.
 *
 *   TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun apps/platform-api/scripts/knowledge-bench.ts
 *   … --files 1000 --chunks 50000 --queries 200 --budget-ms 150 [--explain]
 *
 * With `--meaning` (LNG-1.3) every chunk has a vector too, and the searches are those of the service with the real model
 * (`bun run models:fetch`): the words, the question's vector and the nearest passages, merged. The vectors are mixed from
 * those of 600 real questions, so that they lie as real ones do, and the index over them is built once, at the end. LNG-1
 * asks for a p95 of at most 500 ms over 200,000 chunks on a database of staging's size (2 shared CPUs, 4 GB):
 *
 *   docker run -d --name kbench --cpus 2 --memory 4g --shm-size 1g -e POSTGRES_PASSWORD=<any> -p 127.0.0.1:5473:5432 pgvector/pgvector:1.0.0-pg16-trixie
 *   TEST_DATABASE_URL=postgres://postgres:<any>@127.0.0.1:5473/postgres bun apps/platform-api/scripts/knowledge-bench.ts --meaning --files 4000 --chunks 200000 --budget-ms 500
 *
 * SRC-3.2 (#899) asks for a p95 of at most 300 ms over a million chunks, by words:
 *
 *   … --files 50000 --chunks 1000000 --queries 200 --budget-ms 300
 *
 * With `--readers` (SRC-6) the project's files are copies of a document system with that many people and groups, whose
 * permissions differ from file to file, and the Editor may read about half of them. The list of the files, of the folders
 * and of the sources are measured too, and the search as somebody who reads none of the copies. SRC-6 asks for a p95
 * of at most 300 ms:
 *
 *   … --files 50000 --chunks 100000 --readers 2000 --budget-ms 300
 *
 * With `--shared` (SRC-8, beside `--readers`) the copies are the organisation's: four fifths are of the source with the readers,
 * which is shared with the project, and the others of that many sources that everyone reads and that are shared with another
 * project alone. So a search of the project's Editor leaves these out, and the Owner's too:
 *
 *   … --files 50000 --chunks 100000 --readers 2000 --shared 200 --budget-ms 300
 *
 * The search runs in the `knowledge_search_languages` function (migrations 0160, 0209, 0230_knowledge_search_many), as its owner, so the GIN index serves
 * `@@`; `--explain` writes the plans of the statements in it for one query, and with `--meaning` those of the other function,
 * to the server's log. The rows are written with set-based SQL; their shape is the ingest job's: heading paths, about 1,000 characters of
 * text per chunk drawn from a fixed vocabulary of 1,100 words, the generated `tsv` column. The queries use the 100
 * common words: half are two words, half four (the REST search needs every word, as people type them); a tenth use
 * `match: 'any'`, as the agent jobs do.
 */
import { cpus, totalmem } from 'node:os'
import type { OrgTx } from '@nexgile/db'
import { processEmbedder } from '@nexgile/text-vectors/embedder'
import { vectorLiteral } from '../src/knowledge/embed/fill.ts'
import { devModelDir } from '@nexgile/text-vectors/model'
import { LEAST_SIMILARITY, NEAREST } from '../src/knowledge/meaning.ts'
import { listFiles } from '../src/knowledge/files.ts'
import { listFolders } from '../src/knowledge/folders.ts'
import { createPgKnowledgeRetriever, knowledgeRetrieverOf, type KnowledgeRetriever } from '../src/knowledge/retrieve.ts'
import { listSources } from '../src/knowledge/sources.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../src/specs/store.ts'
import { orgsWorld, twoOrgs } from '../test/helpers/two-orgs.ts'

/** `--name=value` or `--name value`. */
const arg = (name: string, fallback: number, least = 1): number => {
  const at = process.argv.indexOf(`--${name}`)
  const raw = at >= 0 ? process.argv[at + 1] : process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
  const n = raw === undefined ? fallback : Number(raw)
  if (!Number.isInteger(n) || n < least) throw new Error(`--${name} must be a whole number of at least ${least}`)
  return n
}

const FILES = arg('files', 1000)
const CHUNKS = arg('chunks', 50_000)
const QUERIES = arg('queries', 200)
const BUDGET_MS = arg('budget-ms', 150)
const READERS = arg('readers', 0, 0)
const SHARED = arg('shared', 0, 0)
const WARMUP = 20
const MEANING = process.argv.includes('--meaning')

/** Common words of the chunks and the queries. */
const COMMON = (
  'account access agent alert archive audit backup billing branch budget cache calendar capacity checkout client ' +
  'cluster commit compliance contract cookie customer dashboard database deadline deploy device discount domain ' +
  'download draft email encryption endpoint export failover feature firewall gateway glossary handbook incident ' +
  'invoice ledger license limit lockout login merge metric migration mobile network onboarding outage partner ' +
  'password payment permission pipeline policy pricing privacy project quota rate refund region release report ' +
  'request retention review roadmap rollback schema search secret session signup storage subscription support ' +
  'tenant timeout token traffic upload upgrade usage vendor version warehouse webhook workflow'
).split(' ')
const SYLLABLES = ['ba', 'ke', 'lo', 'mi', 'nu', 'ra', 'si', 'to', 'vu', 'ze']
/**
 * The vocabulary (fixed, so every run searches the same text): the common words and 1,000 made-up three-syllable
 * ones, so a word is in about one chunk of nine, as in real documents, rather than in every chunk.
 */
const WORDS = [...COMMON, ...SYLLABLES.flatMap((a) => SYLLABLES.flatMap((b) => SYLLABLES.map((c) => `${a}${b}${c}`)))]

const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] as number
const ms = (n: number) => `${n.toFixed(1)} ms`

/** A deterministic sequence, so the queries are the same on every run. */
function* seeded(seed: number): Generator<number> {
  let x = seed
  for (;;) {
    x = (x * 1103515245 + 12345) % 2147483648
    yield x
  }
}

if (!process.env.TEST_DATABASE_URL) {
  console.error('knowledge-bench: set TEST_DATABASE_URL to the local PostgreSQL (docs/cloud/local-stack.md)')
  process.exit(2)
}

if (SHARED > 0 && READERS === 0) {
  console.error('knowledge-bench: --shared needs --readers')
  process.exit(2)
}

const w = await orgsWorld()
const embedder = MEANING ? processEmbedder({ modelDir: devModelDir(), threads: 2, maxRssMb: 1536 }) : null
let failed = false
try {
  const ctx = await twoOrgs(w, 'kbench')
  const orgId = ctx.orgA.id
  const owner = ctx.members.A.owner
  const editor = ctx.members.A.editor
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: owner.userId, source: 'person' as const }
  const projectId = await w.t.db.withOrg(
    orgId,
    async (tx) => {
      const p = await createProject(tx, sctx, actor, { name: 'Knowledge bench', key: 'KB', description: 'SAG-02 bench', visibility: 'private' })
      await putMember(tx, sctx, actor, p.id, editor.userId, 'editor')
      return p.id
    },
    { userId: owner.userId },
  )

  /** The source that is shared with the project, with `--shared`. */
  let sharedSource: string | undefined

  // ---- fill ----
  const filled = performance.now()
  const sql = w.t.admin
  const vocabulary = `{${WORDS.join(',')}}`
  await sql`
    insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by)
    select gen_random_uuid(), ${orgId}, case when n % 10 = 0 then null else ${projectId}::uuid end, 'bench-' || n || '.md', 'file', 1, 'ready', ${owner.userId}
    from generate_series(1, ${FILES}) as n`
  const contentType = 'text/markdown'
  await sql`
    insert into objects (id, org_id, class, bucket, key, file_name, content_type, size_bytes, state)
    select f.id, f.org_id, 'knowledge', 'objects', 'bench/' || f.id, f.name, ${contentType}, 1000, 'ready' from knowledge_files f where f.org_id = ${orgId}`
  await sql`
    insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256)
    select f.org_id, f.id, 1, f.id, ${contentType}, 1000, ${'0'.repeat(64)} from knowledge_files f where f.org_id = ${orgId}`
  const perFile = Math.ceil(CHUNKS / FILES)
  // ~1,000 characters of text per chunk: 130 words of the vocabulary, picked by a hash of the chunk's position
  await sql`
    insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text)
    select ${orgId}, f.id, 1, f.project_id, o, array['Bench ' || f.name, 'Section ' || o], 'Section ' || o,
      (select string_agg((${vocabulary}::text[])[1 + abs(hashtext(f.id::text || o || ':' || i)) % ${WORDS.length}], ' ') from generate_series(1, 130) as i)
    from (select id, project_id, name, row_number() over (order by id) as r from knowledge_files where org_id = ${orgId}) f,
      generate_series(0, ${perFile - 1}) as o
    where (f.r - 1) * ${perFile} + o < ${CHUNKS}`
  const next = seeded(418)
  const word = () => COMMON[(next.next().value as number) % COMMON.length]!
  if (embedder) {
    await sql`create table bench_topics (n integer primary key, v vector(384) not null)`
    for (let i = 0; i < 600; i++) {
      const [vector] = await embedder.embed('question', [`How does the ${word()} of the ${word()} work with a ${word()}?`])
      if (!vector) throw new Error('the model gave no vector')
      await sql`insert into bench_topics values (${i}, ${vectorLiteral(vector)}::real[]::vector)`
    }
    // the index is dropped while the rows are written: built once, it takes minutes instead of an hour
    const [index] = (await sql`select indexname, indexdef from pg_indexes where indexname = 'knowledge_chunk_vectors_near_384'`) as Array<{ indexname: string; indexdef: string }>
    if (!index) throw new Error('knowledge_chunk_vectors_near_384 is missing: is pgvector installed?')
    // the name and the statement are what PostgreSQL itself said of the index that is named above
    // nosemgrep: sql-built-from-strings
    await sql.unsafe(`drop index ${index.indexname}`)
    await sql`
      insert into knowledge_chunk_vectors (chunk_id, org_id, model, embedding)
      select c.id, c.org_id, ${embedder.model},
        l2_normalize(a.v * array_fill(0.7::real, array[384])::vector + b.v * array_fill(0.2::real, array[384])::vector + d.v * array_fill(0.1::real, array[384])::vector)::real[]
      from (select id, org_id, abs(hashtext(id::text)) as h, abs(hashtext('b' || id)) as i, abs(hashtext('d' || id)) as j from knowledge_chunks) c
      join bench_topics a on a.n = c.h % 600 join bench_topics b on b.n = c.i % 600 join bench_topics d on d.n = c.j % 600`
    const built = performance.now()
    // nosemgrep: sql-built-from-strings
    await sql.unsafe(`set maintenance_work_mem = '900MB'; set max_parallel_maintenance_workers = 1; ${index.indexdef}`)
    console.log(`the index over the vectors was built in ${((performance.now() - built) / 1000).toFixed(0)} s`)
    await sql`analyze knowledge_chunk_vectors`
  }
  if (READERS > 0) {
    // a tenth are groups, each with 50 people and, two of three, inside another group; the Editor is in one of six groups
    const groups = Math.max(1, Math.floor(READERS / 10))
    const people = Math.max(1, READERS - groups)
    const source = Bun.randomUUIDv7()
    await sql`insert into knowledge_sources (id, org_id, project_id, name, kind, state, readers_rule) values (${source}, ${orgId}, ${projectId}, 'Bench site', 'sharepoint', 'ok', 'source')`
    await sql`
      insert into knowledge_principals (id, org_id, source_id, external_id, kind, address)
      select gen_random_uuid(), ${orgId}, ${source}, 'p' || n, 'person', case when n = 1 then ${editor.email} else 'reader-' || n || '@bench.test' end from generate_series(1, ${people}) as n`
    await sql`insert into knowledge_principals (id, org_id, source_id, external_id, kind, name) select gen_random_uuid(), ${orgId}, ${source}, 'g' || n, 'group', 'Group ' || n from generate_series(1, ${groups}) as n`
    await sql`
      insert into knowledge_principal_members (org_id, group_id, member_id)
      select ${orgId}, g.id, p.id from generate_series(1, ${groups}) as n, generate_series(1, 50) as m
        join knowledge_principals g on true join knowledge_principals p on true
      where g.external_id = 'g' || n and p.external_id = 'p' || case when m = 1 and n % 6 = 0 then 1 else 2 + (n * 37 + m * 11) % greatest(${people} - 1, 1) end
      on conflict do nothing`
    await sql`
      insert into knowledge_principal_members (org_id, group_id, member_id)
      select ${orgId}, outer_group.id, inner_group.id from generate_series(1, ${groups}) as n
        join knowledge_principals inner_group on inner_group.external_id = 'g' || n join knowledge_principals outer_group on outer_group.external_id = 'g' || (n + 1)
      where n % 3 <> 0`
    // one list for each group with three people of its own, so as many as there are groups, each on a run of folders
    await sql`insert into knowledge_reader_lists (id, org_id, source_id, digest, layers) select gen_random_uuid(), ${orgId}, ${source}, sha256(convert_to('list ' || n, 'UTF8')), 1 from generate_series(1, ${groups}) as n`
    await sql`
      insert into knowledge_list_readers (org_id, list_id, layer, principal_id)
      select ${orgId}, l.id, 1, p.id from generate_series(1, ${groups}) as n
        join knowledge_reader_lists l on l.digest = sha256(convert_to('list ' || n, 'UTF8'))
        join knowledge_principals p on p.external_id = 'g' || n or p.external_id in ('p' || (2 + n % ${people}), 'p' || (2 + n * 3 % ${people}), 'p' || (2 + n * 7 % ${people}))
      on conflict do nothing`
    await sql`
      insert into knowledge_folders (id, org_id, project_id, name, created_by) select gen_random_uuid(), ${orgId}, ${projectId}, 'Folder ' || n, null from generate_series(1, 500) as n`
    await sql`
      update knowledge_files f set source_id = ${source}, external_id = f.name, access_state = 'mirrored', folder_id = d.id,
        readers_id = (select l.id from knowledge_reader_lists l where l.digest = sha256(convert_to('list ' || (1 + n.n % ${groups}), 'UTF8')))
      from (select id, row_number() over (order by name) as n from knowledge_files where project_id = ${projectId}) n
        left join knowledge_folders d on d.org_id = ${orgId} and n.n % 5 <> 0 and d.name = 'Folder ' || (1 + n.n % 500)
      where n.id = f.id`
    if (SHARED > 0) {
      const other = await w.t.db.withOrg(orgId, async (tx) => (await createProject(tx, sctx, actor, { name: 'Another', key: 'KC', description: 'SRC-8 bench', visibility: 'private' })).id, { userId: owner.userId })
      sharedSource = source
      await sql`
        insert into knowledge_sources (id, org_id, project_id, name, kind, state, readers_rule, shared)
        select gen_random_uuid(), ${orgId}, null, 'Elsewhere ' || n, 'sharepoint', 'ok', 'everyone', true from generate_series(1, ${SHARED}) as n`
      // the files that are in no folder
      await sql`
        update knowledge_files f set source_id = s.id, access_state = 'open', readers_id = null
        from knowledge_sources s where f.org_id = ${orgId} and f.source_id = ${source} and f.folder_id is null and s.org_id = ${orgId} and s.name = 'Elsewhere ' || (1 + abs(hashtext(f.id::text)) % ${SHARED})`
      await sql`update knowledge_files set project_id = null, folder_id = null where org_id = ${orgId} and project_id is not null`
      await sql`update knowledge_chunks set project_id = null where org_id = ${orgId} and project_id is not null`
      await sql`update knowledge_sources set project_id = null, shared = true where id = ${source}`
      await sql`insert into knowledge_source_projects (org_id, source_id, project_id) select ${orgId}, id, case when id = ${source} then ${projectId}::uuid else ${other}::uuid end from knowledge_sources where org_id = ${orgId}`
    }
    for (const table of ['knowledge_principals', 'knowledge_principal_members', 'knowledge_reader_lists', 'knowledge_list_readers', 'knowledge_folders', 'knowledge_sources', 'knowledge_source_projects']) {
      // the names stand in the line above
      // nosemgrep: sql-built-from-strings
      await sql.unsafe(`analyze ${table}`)
    }
  }
  for (const table of ['knowledge_files', 'knowledge_versions', 'knowledge_chunks']) {
    // the names stand in the line above
    // nosemgrep: sql-built-from-strings
    await sql.unsafe(`vacuum analyze ${table}`)
  }
  const fillSeconds = (performance.now() - filled) / 1000
  const [{ files, chunks }] = (await sql`
    select (select count(*)::int from knowledge_files where org_id = ${orgId}) as files, (select count(*)::int from knowledge_chunks where org_id = ${orgId}) as chunks`) as [{ files: number; chunks: number }]

  if (process.argv.includes('--explain')) {
    // the statements inside the functions, as they run: auto_explain writes their plans to the server's log
    const [vector] = embedder ? await embedder.embed('question', ['How does the refund of an invoice work?']) : []
    await sql.begin(async (tx) => {
      await tx.unsafe(`load 'auto_explain'; set local auto_explain.log_min_duration = 0; set local auto_explain.log_analyze = on; set local auto_explain.log_nested_statements = on`)
      await tx`select set_config('app.org_id', ${orgId}, true)`
      await tx`select count(*) from knowledge_search_languages('refund & invoic'::tsquery, null, null, true, ${projectId}::uuid, '{}', 2, ${NEAREST})`
      if (embedder && vector) await tx`select count(*) from knowledge_search_meaning(${embedder.model}, ${vectorLiteral(vector)}::real[], true, ${projectId}::uuid, ${NEAREST}, ${LEAST_SIMILARITY}::real)`
    })
    console.log("the plans are in the database server's log")
  }

  // ---- measure ----
  const queries = Array.from({ length: WARMUP + QUERIES }, (_, i) => ({
    // by meaning each question is new, because the reader keeps the last ones; `how` and `what` are no words of the text search
    query: Array.from({ length: i % 2 === 0 ? 2 : 4 }, word).join(' ') + (embedder ? ` ${i % 4 === 0 ? 'how' : 'what'}` : ''),
    match: i % 10 === 0 ? ('any' as const) : ('all' as const),
  }))
  type Ask = (tx: OrgTx, query: (typeof queries)[number]) => Promise<{ length: number }>
  const measure = async (name: string, ask: Ask, who = editor) => {
    const times: number[] = []
    let hits = 0
    for (const [i, query] of queries.entries()) {
      const t0 = performance.now()
      const found = await w.t.db.withOrg(orgId, (tx) => ask(tx, query), { userId: who.userId })
      const took = performance.now() - t0
      if (i >= WARMUP) {
        times.push(took)
        hits += found.length
      }
    }
    times.sort((a, b) => a - b)
    const p95 = percentile(times, 95)
    if (p95 > BUDGET_MS) failed = true
    return `| ${name} | ${ms(percentile(times, 50))} | ${ms(p95)} | ${ms(times.at(-1)!)} | ${p95 > BUDGET_MS ? '**no**' : 'yes'} | ${(hits / QUERIES).toFixed(1)} |`
  }
  const search = (retriever: KnowledgeRetriever, viewerId: string): Ask => (tx, { query, match }) => retriever.search(tx, { projectId, viewerId, query, match })
  const byWords = createPgKnowledgeRetriever({ route: 'rest' })
  const rows = [await measure('by words, a project Editor', search(byWords, editor.userId))]
  if (embedder) rows.push(await measure('by words and meaning, a project Editor', search(knowledgeRetrieverOf({ ...w.deps, embedder }, 'rest'), editor.userId)))
  if (READERS > 0) {
    const count = (who: typeof editor) => w.t.db.withOrg(orgId, async (tx) => (await tx.named('bench.files')<{ n: number }>`select count(*)::int as n from knowledge_files where org_id = ${orgId}`)[0]!.n, { userId: who.userId })
    console.log(`The Editor may read ${await count(editor)} files, the Owner ${await count(owner)}`)
    rows.push(await measure('by words, the Owner, who may read no copy', search(byWords, owner.userId), owner))
    rows.push(await measure('the first 50 files of the list, a project Editor', async (tx) => (await listFiles(tx, projectId, { limit: 50 })).items))
    rows.push(await measure('the files with a word in their name, a project Editor', async (tx) => (await listFiles(tx, projectId, { limit: 50, query: '99' })).items))
    rows.push(await measure('the folders, a project Editor', (tx) => listFolders(tx, projectId)))
    rows.push(await measure('the sources, a project Editor', (tx) => listSources(tx, projectId)))
    const shared = sharedSource
    if (shared) rows.push(await measure('the first 50 files of the shared source, a project Editor', async (tx) => (await listFiles(tx, projectId, { limit: 50, sourceId: shared })).items))
  }

  // ---- report ----
  const [{ version }] = (await sql`select version()`) as [{ version: string }]
  const cpu = cpus()
  console.log('')
  console.log(`Machine: ${cpu[0]?.model ?? 'unknown CPU'} × ${cpu.length}, ${(totalmem() / 1024 ** 3).toFixed(1)} GiB, ${process.platform} ${process.arch}, Bun ${Bun.version}`)
  console.log(`Database: ${version.split(' on ')[0]}`)
  console.log(`Data: ${files} files, ${chunks} chunks (filled in ${fillSeconds.toFixed(0)} s); ${QUERIES} queries after ${WARMUP} warm-up queries`)
  if (embedder) {
    const came = [...w.deps.metrics.registry.render().matchAll(/^knowledge_search_meaning_total\{route="rest",result="(\w+)"\} (\d+)$/gm)].map((m) => `${m[1]} ${m[2]}`)
    console.log(`The vectors of the questions: ${came.join(', ')}`)
  }
  console.log('')
  console.log(`| What is asked | p50 | p95 | Max | p95 ≤ ${BUDGET_MS} ms | Hits |`)
  console.log('|---|---|---|---|---|---|')
  for (const row of rows) console.log(row)
} finally {
  await embedder?.close()
  await w.close()
}
process.exit(failed ? 1 : 0)
