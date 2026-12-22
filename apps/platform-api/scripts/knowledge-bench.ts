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
 * The search runs in the `knowledge_search` function (migration 0072), as its owner, so the GIN index serves `@@`;
 * `--explain` prints the plan of its statement for one query (with `--meaning`, those of both functions go to the server's
 * log). The rows are written with set-based SQL; their shape is the ingest job's: heading paths, about 1,000 characters of
 * text per chunk drawn from a fixed vocabulary of 1,100 words, the generated `tsv` column. The queries use the 100
 * common words: half are two words, half four (the REST search needs every word, as people type them); a tenth use
 * `match: 'any'`, as the agent jobs do.
 */
import { cpus, totalmem } from 'node:os'
import { processEmbedder } from '../src/knowledge/embed/embedder.ts'
import { vectorLiteral } from '../src/knowledge/embed/fill.ts'
import { devModelDir } from '../src/knowledge/embed/model.ts'
import { LEAST_SIMILARITY, NEAREST } from '../src/knowledge/meaning.ts'
import { createPgKnowledgeRetriever, knowledgeRetrieverOf, type KnowledgeRetriever } from '../src/knowledge/retrieve.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../src/specs/store.ts'
import { orgsWorld, twoOrgs } from '../test/helpers/two-orgs.ts'

/** `--name=value` or `--name value`. */
const arg = (name: string, fallback: number): number => {
  const at = process.argv.indexOf(`--${name}`)
  const raw = at >= 0 ? process.argv[at + 1] : process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]
  const n = raw === undefined ? fallback : Number(raw)
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a whole number of at least 1`)
  return n
}

const FILES = arg('files', 1000)
const CHUNKS = arg('chunks', 50_000)
const QUERIES = arg('queries', 200)
const BUDGET_MS = arg('budget-ms', 150)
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

  // ---- fill ----
  const filled = performance.now()
  const sql = w.t.admin
  const vocabulary = `{${WORDS.join(',')}}`
  await sql`
    insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by)
    select gen_random_uuid(), ${orgId}, case when n % 10 = 0 then null else ${projectId}::uuid end, 'bench-' || n || '.md', 'file', 1, 'ready', ${owner.userId}
    from generate_series(1, ${FILES}) as n`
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
    await sql.unsafe(`drop index ${index.indexname}`)
    await sql`
      insert into knowledge_chunk_vectors (chunk_id, org_id, model, embedding)
      select c.id, c.org_id, ${embedder.model},
        l2_normalize(a.v * array_fill(0.7::real, array[384])::vector + b.v * array_fill(0.2::real, array[384])::vector + d.v * array_fill(0.1::real, array[384])::vector)::real[]
      from (select id, org_id, abs(hashtext(id::text)) as h, abs(hashtext('b' || id)) as i, abs(hashtext('d' || id)) as j from knowledge_chunks) c
      join bench_topics a on a.n = c.h % 600 join bench_topics b on b.n = c.i % 600 join bench_topics d on d.n = c.j % 600`
    const built = performance.now()
    await sql.unsafe(`set maintenance_work_mem = '900MB'; set max_parallel_maintenance_workers = 1; ${index.indexdef}`)
    console.log(`the index over the vectors was built in ${((performance.now() - built) / 1000).toFixed(0)} s`)
    await sql`analyze knowledge_chunk_vectors`
  }
  await sql`analyze knowledge_files`
  await sql`analyze knowledge_chunks`
  const fillSeconds = (performance.now() - filled) / 1000
  const [{ files, chunks }] = (await sql`
    select (select count(*)::int from knowledge_files where org_id = ${orgId}) as files, (select count(*)::int from knowledge_chunks where org_id = ${orgId}) as chunks`) as [{ files: number; chunks: number }]

  if (process.argv.includes('--explain') && embedder) {
    // the statements inside both functions, as they run: auto_explain writes their plans to the server's log
    const [vector] = await embedder.embed('question', ['How does the refund of an invoice work?'])
    await sql.begin(async (tx) => {
      await tx.unsafe(`load 'auto_explain'; set local auto_explain.log_min_duration = 0; set local auto_explain.log_analyze = on; set local auto_explain.log_nested_statements = on`)
      await tx`select set_config('app.org_id', ${orgId}, true)`
      await tx`select count(*) from knowledge_search_languages('refund & invoice'::tsquery, null, null, true, ${projectId}::uuid, '{}', 2, ${NEAREST})`
      await tx`select count(*) from knowledge_search_meaning(${embedder.model}, ${vectorLiteral(vector!)}::real[], true, ${projectId}::uuid, ${NEAREST}, ${LEAST_SIMILARITY}::real)`
    })
    console.log("the plans of both functions are in the database server's log")
  } else if (process.argv.includes('--explain')) {
    // The plan of one two-word query as `knowledge_search` (migration 0072) runs it: its statement, as its owner (the
    // test database's superuser here, like the migrating role not held back by row-level security), in the
    // organisation's transaction. Under row-level security the same statement reads every chunk (no GIN index).
    const plan = await sql.begin(async (tx) => {
      await tx`select set_config('app.org_id', ${orgId}, true)`
      return tx`
        explain (analyze, buffers)
        with ranked as (
          select c.file_id, c.version, c.heading_path, c.text, ts_rank_cd(c.tsv, q) as score,
            row_number() over (partition by c.file_id order by ts_rank_cd(c.tsv, q) desc, c.ordinal) as n
          from knowledge_chunks c, websearch_to_tsquery('english', ${`${COMMON[0]} ${COMMON[1]}`}) q
          where c.org_id = nullif(current_setting('app.org_id', true), '')::uuid and c.tsv @@ q
            and ((true and c.project_id is null) or c.project_id = ${projectId}::uuid)
        )
        select r.file_id from ranked r join knowledge_files f on f.id = r.file_id and f.org_id = nullif(current_setting('app.org_id', true), '')::uuid
        where r.n <= 2 and f.status in ('ready', 'uploading', 'processing') order by r.score desc limit 8`
    })
    for (const line of plan as Array<Record<string, string>>) console.log(Object.values(line)[0])
  }

  // ---- measure ----
  const queries = Array.from({ length: WARMUP + QUERIES }, (_, i) => ({
    // by meaning each question is new, because the reader keeps the last ones; `how` and `what` are no words of the text search
    query: Array.from({ length: i % 2 === 0 ? 2 : 4 }, word).join(' ') + (embedder ? ` ${i % 4 === 0 ? 'how' : 'what'}` : ''),
    match: i % 10 === 0 ? ('any' as const) : ('all' as const),
  }))
  const measure = async (name: string, retriever: KnowledgeRetriever) => {
    const times: number[] = []
    let hits = 0
    for (const [i, { query, match }] of queries.entries()) {
      const t0 = performance.now()
      const found = await w.t.db.withOrg(orgId, (tx) => retriever.search(tx, { projectId, viewerId: editor.userId, query, match }), { userId: editor.userId })
      const took = performance.now() - t0
      if (i >= WARMUP) {
        times.push(took)
        hits += found.length
      }
    }
    times.sort((a, b) => a - b)
    const p95 = percentile(times, 95)
    if (p95 > BUDGET_MS) failed = true
    return `| ${name}, a project Editor | ${ms(percentile(times, 50))} | ${ms(p95)} | ${ms(times.at(-1)!)} | ${p95 > BUDGET_MS ? '**no**' : 'yes'} | ${(hits / QUERIES).toFixed(1)} |`
  }
  const rows = [await measure('by words', createPgKnowledgeRetriever({ route: 'rest' }))]
  if (embedder) rows.push(await measure('by words and meaning', knowledgeRetrieverOf({ ...w.deps, embedder }, 'rest')))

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
  console.log(`| Search | p50 | p95 | Max | p95 ≤ ${BUDGET_MS} ms | Hits |`)
  console.log('|---|---|---|---|---|---|')
  for (const row of rows) console.log(row)
} finally {
  await embedder?.close()
  await w.close()
}
process.exit(failed ? 1 : 0)
