#!/usr/bin/env bun
/**
 * LNG-1: how often a search in Knowledge finds the right passage. 60 made-up questions
 * (`scripts/knowledge-search-eval/questions.json`) over 20 made-up files, 11 in English and 9 in German: the share with
 * the right passage first and among the first five, with at most two hits a file as the search gives them.
 *
 *   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres bun scripts/knowledge-search-eval.ts [--models <folder>] [--threads 2]
 *
 * Without `--models` it asks today's search alone, by words, in a database made by PLT-02's `createTestDatabase()` and
 * dropped at the end. With it, it also downloads the open models of docs/adr/0021-search-by-meaning.md into the folder
 * (1.1 GB, once) and prints the record's table: each model alone, and its list merged with the words' by reciprocal rank.
 * Nothing but the download leaves this machine.
 */
import { cpus } from 'node:os'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chunkMarkdown } from '../apps/platform-api/src/knowledge/chunker.ts'
import { replaceChunks } from '../apps/platform-api/src/knowledge/ingest.ts'
import { createPgKnowledgeRetriever, HITS_PER_FILE } from '../apps/platform-api/src/knowledge/retrieve.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../apps/platform-api/src/specs/store.ts'
import { orgsWorld, twoOrgs } from '../apps/platform-api/test/helpers/two-orgs.ts'

const FOLDER = join(import.meta.dir, 'knowledge-search-eval')
/** Hits taken from each list before they are merged, and the constant of reciprocal rank. */
const NEAREST = 50
const RANK_CONSTANT = 60

interface Question {
  id: string
  kind: 'words' | 'meaning' | 'across' | 'code'
  ask: string
  file: string
  section: string
}
interface Passage {
  file: string
  section: string
  /** The heading path in front of the text, as a model reads it. */
  input: string
}

const { questions, nothing } = JSON.parse(readFileSync(join(FOLDER, 'questions.json'), 'utf8')) as { questions: Question[]; nothing: string[] }
const files = readdirSync(join(FOLDER, 'files')).sort()
const chunksOf = new Map(files.map((f) => [f, chunkMarkdown(readFileSync(join(FOLDER, 'files', f), 'utf8'))]))
const passages: Passage[] = files.flatMap((file) => chunksOf.get(file)!.map((c) => ({ file, section: c.headingPath.at(-1) ?? '', input: `${c.headingText}\n${c.text}` })))

const arg = (name: string): string | undefined => {
  const at = process.argv.indexOf(`--${name}`)
  return at >= 0 ? process.argv[at + 1] : undefined
}

/** Today's search for each question: indexes into `passages`, best first. */
async function byWords(): Promise<number[][]> {
  const w = await orgsWorld()
  try {
    const { orgA, members } = await twoOrgs(w, 'searcheval')
    const { userId } = members.A.owner
    const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(orgA.id, fn, { userId })
    const context = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
    const projectId = await inOrg(async (tx) => (await createProject(tx, context, { userId, source: 'person' }, { name: 'Search', key: 'SRCH', description: '', visibility: 'private' })).id)
    for (const [name, chunks] of chunksOf) {
      const [file] = (await w.t.admin`
        insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status)
        values (gen_random_uuid(), ${orgA.id}, ${projectId}, ${name}, 'file', 1, 'ready') returning id`) as Array<{ id: string }>
      await inOrg((tx) => replaceChunks(tx, { fileId: file!.id, version: 1, projectId, chunks }))
    }
    const retriever = createPgKnowledgeRetriever()
    const lists: number[][] = []
    for (const q of questions) {
      const hits = await inOrg((tx) => retriever.search(tx, { projectId, viewerId: userId, query: q.ask, limit: 20 }))
      lists.push(hits.map((h) => passages.findIndex((p) => p.file === h.name && p.section === h.headingPath.at(-1))))
    }
    return lists
  } finally {
    await w.close()
  }
}

/** At most HITS_PER_FILE of each file, in the list's order. */
function perFile(list: readonly number[]): number[] {
  const seen = new Map<string, number>()
  return list.filter((i) => {
    const file = passages[i]!.file
    const n = (seen.get(file) ?? 0) + 1
    seen.set(file, n)
    return n <= HITS_PER_FILE
  })
}

function merge(a: readonly number[], b: readonly number[]): number[] {
  const score = new Map<number, number>()
  for (const list of [a, b]) list.forEach((i, rank) => score.set(i, (score.get(i) ?? 0) + 1 / (RANK_CONSTANT + rank + 1)))
  return [...score].sort((x, y) => y[1] - x[1]).map(([i]) => i)
}

interface Score {
  first: number
  five: number
  kinds: Record<Question['kind'], string>
  missed: string[]
}
function score(lists: readonly number[][]): Score {
  const kinds = {} as Record<Question['kind'], [number, number]>
  const s = { first: 0, five: 0, missed: [] as string[] }
  questions.forEach((q, n) => {
    const at = perFile(lists[n]!).findIndex((i) => passages[i]!.file === q.file && passages[i]!.section === q.section)
    const kind = (kinds[q.kind] ??= [0, 0])
    kind[1]++
    if (at === 0) s.first++
    if (at >= 0 && at < 5) {
      s.five++
      kind[0]++
    } else s.missed.push(q.id)
  })
  return { ...s, kinds: Object.fromEntries(Object.entries(kinds).map(([k, [hit, of]]) => [k, `${hit}/${of}`])) as Score['kinds'] }
}
const share = (n: number) => `${n} (${Math.round((n / questions.length) * 100)} %)`
const line = (name: string, s: Score) => `${name.padEnd(64)} first ${share(s.first).padEnd(10)} first five ${share(s.five).padEnd(10)} ${Object.entries(s.kinds).map(([k, v]) => `${k} ${v}`).join(', ')}; missed ${s.missed.join(' ') || 'none'}`

console.log(`${questions.length} questions, ${files.length} files, ${passages.length} passages`)
const words = await byWords()
console.log(line('by words', score(words)))

const folder = arg('models')
if (folder) {
  const threads = Number(arg('threads') ?? 2)
  const { loadModel, MODELS } = await import('./knowledge-search-eval/embed.ts')
  // passages of 1,300 to 1,500 characters, as a long document has them: the files' texts one after the other
  const text = passages.map((p) => p.input).join('\n')
  const long = Array.from({ length: 16 }, (_, i) => text.slice(i * 1400, (i + 1) * 1400))
  console.log(`models on ${threads} threads of ${cpus()[0]?.model} (${cpus().length} cores)`)
  for (const spec of MODELS) {
    const before = process.memoryUsage().rss
    const model = await loadModel(spec, folder, threads)
    const vectors = await model.passages(passages.map((p) => p.input))
    const t0 = performance.now()
    await model.passages(long)
    const longMs = (performance.now() - t0) / long.length
    const memory = (process.memoryUsage().rss - before) / 1e6
    const near = (q: Float32Array) => vectors.map((v, i) => [v.reduce((sum, x, j) => sum + x * q[j]!, 0), i] as const).sort((a, b) => b[0] - a[0])
    const asked: number[] = []
    const lists: number[][] = []
    const right: number[] = []
    for (const q of questions) {
      const t1 = performance.now()
      const v = await model.question(q.ask)
      asked.push(performance.now() - t1)
      const all = near(v)
      right.push(all.find(([, i]) => passages[i]!.file === q.file && passages[i]!.section === q.section)![0])
      lists.push(all.slice(0, NEAREST).map(([, i]) => i))
    }
    const none: number[] = []
    for (const ask of nothing) none.push(near(await model.question(ask))[0]![0])
    const middle = (list: number[]) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]!
    console.log(line(`${spec.name}, by meaning alone`, score(lists)))
    console.log(line(`${spec.name}, merged with words`, score(lists.map((l, n) => merge(l, words[n]!)))))
    console.log(
      `  ${spec.weights} million weights, ${spec.licence}, ${(model.bytes / 1e6).toFixed(0)} MB, ${vectors[0]!.length} numbers; a passage of 1,400 characters ${longMs.toFixed(0)} ms, a question ${middle(asked).toFixed(0)} ms, loaded in ${(model.loadMs / 1000).toFixed(1)} s, ${memory.toFixed(0)} MB of memory`,
    )
    console.log(`  similarity of the right passage: lowest ${Math.min(...right).toFixed(3)}, median ${middle(right).toFixed(3)}; best similarity of ${nothing.length} questions without an answer: median ${middle(none).toFixed(3)}, highest ${Math.max(...none).toFixed(3)}`)
  }
}
process.exit(0)
