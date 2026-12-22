/**
 * How long the job `knowledge.embed` (LNG-1.2) takes for many passages, and the memory of the model's process:
 *
 *   TEST_DATABASE_URL=postgres://<admin>@127.0.0.1:<port>/postgres bun scripts/knowledge-embed-bench.ts [passages]
 *
 * It fills a database of its own with passages of this repository's documents (10,000 without a number, some 400
 * characters each on average), runs the job as the worker does until nothing is left, with the real model
 * (`bun run models:fetch`), and prints a line a minute. In between it uploads a small file and says how long that one
 * waited for its vectors. The database is dropped at the end.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { chunkMarkdown, type Chunk } from '../src/knowledge/chunker.ts'
import { processEmbedder } from '../src/knowledge/embed/embedder.ts'
import { createEmbedFiller } from '../src/knowledge/embed/fill.ts'
import { devModelDir } from '../src/knowledge/embed/model.ts'
import { residentBytes } from '../src/knowledge/converter-process.ts'
import { replaceChunks } from '../src/knowledge/ingest.ts'
import { orgsWorld, twoOrgs } from '../test/helpers/two-orgs.ts'

const wanted = Number(process.argv[2] ?? 10_000)
const threads = Number(process.env.KNOWLEDGE_EMBED_THREADS ?? 2)
const root = resolve(import.meta.dir, '../../..')

const texts = (readdirSync(join(root, 'docs'), { recursive: true }) as string[])
  .filter((f) => f.endsWith('.md'))
  .sort()
  .map((f) => ({ name: f, chunks: chunkMarkdown(readFileSync(join(root, 'docs', f), 'utf8')) }))

const w = await orgsWorld()
const { t } = w
const org = (await twoOrgs(w, 'bench')).orgA.id

async function addFile(name: string, chunks: Chunk[], minutesAgo: number): Promise<void> {
  const id = Bun.randomUUIDv7()
  await t.admin`insert into knowledge_files (id, org_id, name, kind, status, updated_at) values (${id}, ${org}, ${name}, 'file', 'ready', now() - make_interval(mins => ${minutesAgo}))`
  await t.db.withOrg(org, (tx) => replaceChunks(tx, { fileId: id, version: 1, projectId: null, chunks }))
}

let passages = 0
let characters = 0
for (let round = 0; passages < wanted; round++) {
  for (const file of texts) {
    const chunks = file.chunks.slice(0, wanted - passages)
    if (chunks.length === 0) continue
    await addFile(`${round}/${file.name}`, chunks, 60 + round)
    passages += chunks.length
    characters += chunks.reduce((n, c) => n + c.headingText.length + c.text.length, 0)
  }
}
console.log(`${passages} passages, ${Math.round(characters / passages)} characters each with their headings; ${threads} threads`)

let peak = 0
const pids = new Set<number>()
const embedder = processEmbedder({ modelDir: devModelDir(), threads, maxRssMb: 1536, onSpawn: (_kind, pid) => pids.add(pid) })
const watch = setInterval(() => void Promise.all([...pids].map(residentBytes)).then((all) => (peak = Math.max(peak, all.reduce<number>((n, b) => n + (b ?? 0), 0)))), 500)
// files from before at full speed: the time of the work itself
const filler = createEmbedFiller({ embedder, enabled: () => true, fillPercent: 100 })
const log = { warn: (msg: string, fields: unknown) => console.log(msg, fields) } as never
const vectors = async (like = '%') => Number((await t.admin`select count(*)::int as n from knowledge_chunk_vectors v join knowledge_chunks c on c.id = v.chunk_id join knowledge_files f on f.id = c.file_id where f.name like ${like}`)[0].n)

const started = performance.now()
let uploadedAt = 0
let waited = 0
let said = started
for (;;) {
  const run = filler.run({ db: t.db, signal: new AbortController().signal, log })
  if (uploadedAt === 0 && performance.now() - started > 5000) {
    await Bun.sleep(2000)
    await addFile('new.md', chunkMarkdown(readFileSync(join(root, 'docs/adr/0021-search-by-meaning.md'), 'utf8')), 0)
    uploadedAt = performance.now()
    const all = Number((await t.admin`select count(*)::int as n from knowledge_chunks c join knowledge_files f on f.id = c.file_id where f.name = 'new.md'`)[0].n)
    while ((await vectors('new.md')) < all) await Bun.sleep(250)
    waited = performance.now() - uploadedAt
    console.log(`a file of ${all} passages, uploaded meanwhile, had all its vectors after ${(waited / 1000).toFixed(1)} s`)
  }
  const { ended } = await run
  const now = performance.now()
  if (now - said > 60_000 || ended !== 'time') {
    said = now
    const n = await vectors()
    console.log(`${n} vectors after ${((now - started) / 60_000).toFixed(1)} min, ${((now - started) / n).toFixed(0)} ms each; the model's process at most ${(peak / 1e6).toFixed(0)} MB`)
  }
  if (ended !== 'time') {
    console.log(`ended: ${ended}`)
    break
  }
}
const [size] = await t.admin`select pg_size_pretty(pg_table_size('knowledge_chunk_vectors')) as rows, pg_size_pretty(pg_indexes_size('knowledge_chunk_vectors')) as indexes`
console.log(`knowledge_chunk_vectors: ${size.rows}, its indexes ${size.indexes}`)
clearInterval(watch)
await embedder.close()
await w.close()
process.exit(0)
