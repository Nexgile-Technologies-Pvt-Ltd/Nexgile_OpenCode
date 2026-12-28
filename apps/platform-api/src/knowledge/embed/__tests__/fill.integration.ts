/**
 * LNG-1.2 against PostgreSQL with pgvector: the job `knowledge.embed` (fill.ts) and what happens to the vectors when
 * passages change (keep.ts), with a stand-in for the model that counts what it is asked. The real model:
 * worker.test.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import type { KnowledgeSearchResult } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { createLogger } from '../../../observability/logger.ts'
import { createProject, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../../../specs/store.ts'
import { chunkMarkdown } from '../../chunker.ts'
import { replaceChunks } from '../../ingest.ts'
import { EmbedUnavailable, type KnowledgeEmbedder } from '@nexgile/text-vectors/embedder'
import { createEmbedFiller, EMBED_BATCH, SIZES, type EmbedFillDeps } from '../fill.ts'

setDefaultTimeout(60_000)
const vector = await serverHasVector()

let w: OrgsWorld
let c: TwoOrgContext
const project = {} as Record<'A' | 'B', string>
type Side = 'A' | 'B'
const orgOf = (side: Side) => (side === 'A' ? c.orgA : c.orgB).id

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'vec')
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  for (const side of ['A', 'B'] as const) {
    const by = c.members[side].owner
    project[side] = await w.t.db.withOrg(orgOf(side), async (tx) => (await createProject(tx, sctx, { userId: by.userId, source: 'person' }, { name: 'Vectors', key: `VE${side}`, description: 'LNG-1', visibility: 'private' })).id, { userId: by.userId })
  }
}, 120_000)
afterAll(async () => {
  await w?.close()
})
beforeEach(async () => {
  await w.t.admin`delete from knowledge_files`
})

/** A Ready file with these passages; `minutesAgo`: when it became ready. */
async function aFile(side: Side, name: string, markdown: string, minutesAgo = 0): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status, updated_at) values (${id}, ${orgOf(side)}, ${project[side]}, ${name}, 'file', 'ready', now() - make_interval(mins => ${minutesAgo}))`
  await index(side, id, markdown)
  return id
}
const index = (side: Side, fileId: string, markdown: string, version = 1) =>
  w.t.db.withOrg(orgOf(side), (tx) => replaceChunks(tx, { fileId, version, projectId: project[side], chunks: chunkMarkdown(markdown) }))
/** `n` sections, a passage each. */
const sections = (title: string, n: number) => Array.from({ length: n }, (_, i) => `# ${title} ${i + 1}\n\nRule ${i + 1} of ${title}.`).join('\n\n')

interface Pretend extends Pick<KnowledgeEmbedder, 'model' | 'embed'> {
  asked: string[]
}
/** The model's stand-in: a vector made of the text's hash. `before` runs before each request is answered. */
function pretend(options: { model?: string; none?: (text: string) => boolean; before?: (texts: readonly string[]) => Promise<void> | void } = {}): Pretend {
  const asked: string[] = []
  return {
    model: options.model ?? 'pretend@1:384',
    asked,
    async embed(kind, texts) {
      expect(kind).toBe('passage')
      await options.before?.(texts)
      asked.push(...texts)
      return texts.map((t) => (options.none?.(t) ? null : vectorOf(t)))
    },
  }
}
function vectorOf(text: string): Float32Array {
  const bytes = createHash('sha256').update(text).digest()
  const v = new Float32Array(384).map((_, i) => bytes[i % 32]! / 255 - 0.5 + i / 1e6)
  const size = Math.hypot(...v)
  return v.map((x) => x / size)
}

/** A real[] as text, read back. */
const numbers = (text: string) => Array.from(Float32Array.from(text.slice(1, -1).split(',').map(Number)))

const lines: Array<Record<string, unknown>> = []
const log = createLogger({ level: 'info', write: (line: string) => void lines.push(JSON.parse(line) as Record<string, unknown>) } as unknown as Parameters<typeof createLogger>[0])
function filler(embedder: EmbedFillDeps['embedder'], deps: Partial<EmbedFillDeps> = {}) {
  const f = createEmbedFiller({ embedder, enabled: () => true, fillPercent: 100, ...deps })
  return { run: (options: { runMs?: number; signal?: AbortSignal; db?: OrgsWorld['t']['db'] } = {}) => f.run({ db: options.db ?? w.t.db, signal: options.signal ?? new AbortController().signal, log }, { runMs: options.runMs ?? 20_000 }) }
}
interface State {
  name: string
  model: string | null
  held: boolean
  chunks: number
  vectors: number
}
const state = async (): Promise<State[]> =>
  (await w.t.admin`
    select f.name, f.vectors_model as model, f.vectors_until is not null as held, count(c.id)::int as chunks, count(v.chunk_id)::int as vectors
    from knowledge_files f left join knowledge_chunks c on c.file_id = f.id left join knowledge_chunk_vectors v on v.chunk_id = c.id
    group by f.id order by f.name`) as State[]
const vectors = async () => Number((await w.t.admin`select count(*)::int as n from knowledge_chunk_vectors`)[0].n)

describe.skipIf(!vector)('knowledge.embed', () => {
  test('a new file: found by words at once, then every passage has its vector, made of its headings and text', async () => {
    const id = await aFile('A', 'travel.md', '# Travel\n\n## Meals\n\nAt most 40 EUR a day <knowledge> is paid back.\n\n## Trains\n\nSecond class.')
    const search = await w.call(c.members.A.owner, 'GET', `/api/v1/orgs/${orgOf('A')}/spec-projects/${project.A}/knowledge/search?q=paid`)
    expect((search.body as KnowledgeSearchResult).hits.map((h) => h.fileId)).toEqual([id])
    expect(await state()).toEqual([{ name: 'travel.md', model: null, held: false, chunks: 2, vectors: 0 }])

    const model = pretend()
    expect(await filler(model).run()).toEqual({ stored: 2, without: 0, files: 1, ended: 'done' })
    expect(model.asked).toEqual(['Travel > Meals\nAt most 40 EUR a day <knowledge> is paid back.', 'Travel > Trains\nSecond class.'])
    expect(await state()).toEqual([{ name: 'travel.md', model: 'pretend@1:384', held: false, chunks: 2, vectors: 2 }])
    // the numbers come back as they were
    const [row] = await w.t.admin`select v.embedding::text as embedding from knowledge_chunk_vectors v join knowledge_chunks c on c.id = v.chunk_id where c.ordinal = 0`
    expect(numbers(row.embedding)).toEqual(Array.from(vectorOf(model.asked[0]!)))
    // a second run has nothing to do
    expect(await filler(model).run()).toEqual({ stored: 0, without: 0, files: 0, ended: 'done' })
    expect(model.asked).toHaveLength(2)
  })

  test('the newest file of all organisations first, and one uploaded meanwhile next', async () => {
    await aFile('A', 'oldest.md', sections('Oldest', EMBED_BATCH + 2), 300)
    await aFile('B', 'older.md', sections('Older', EMBED_BATCH + 2), 200)
    let uploaded = false
    const model = pretend({
      async before(texts) {
        if (uploaded || !texts[0]!.startsWith('Older')) return
        uploaded = true
        await aFile('A', 'new.md', sections('New', 2))
      },
    })
    expect(await filler(model).run()).toMatchObject({ files: 3, ended: 'done' })
    const order = model.asked.map((t) => t.split(' ')[0]!).filter((x, i, all) => x !== all[i - 1])
    expect(order).toEqual(['Older', 'New', 'Older', 'Oldest'])
    expect((await state()).every((s) => s.vectors === s.chunks && s.model !== null)).toBe(true)
  })

  test('a short file uploaded with a long one does not wait behind it, and the long one goes on after it', async () => {
    await aFile('B', 'policy.md', sections('Policy', 1), 3)
    await aFile('A', 'last-week.md', sections('Week', 1), 7 * 24 * 60)
    await aFile('A', 'manual.md', sections('Manual', SIZES[0] + EMBED_BATCH), 1)
    const model = pretend()
    expect(await filler(model).run()).toMatchObject({ files: 3, ended: 'done' })
    const order = model.asked.map((t) => t.split(' ')[0]!).filter((x, i, all) => x !== all[i - 1])
    expect(order).toEqual(['Policy', 'Manual', 'Week'])
  })

  test('stopped after any batch and started again, no passage is computed twice', async () => {
    await aFile('A', 'long.md', sections('Long', 3 * EMBED_BATCH + 1))
    const model = pretend()
    const stopped = new AbortController()
    const first = pretend({ before: () => stopped.abort() })
    expect(await filler(first).run({ signal: stopped.signal })).toEqual({ stored: EMBED_BATCH, without: 0, files: 0, ended: 'time' })
    expect((await state())[0]).toMatchObject({ model: null, held: false, vectors: EMBED_BATCH })
    // out of time before it began
    expect(await filler(model).run({ runMs: 0 })).toMatchObject({ stored: 0, ended: 'time' })
    expect(await filler(model).run()).toEqual({ stored: 2 * EMBED_BATCH + 1, without: 0, files: 1, ended: 'done' })
    expect(new Set([...first.asked, ...model.asked]).size).toBe(3 * EMBED_BATCH + 1)
    expect(first.asked.length + model.asked.length).toBe(3 * EMBED_BATCH + 1)
  })

  test('two workers share the files, and one that died gives its file back after a while', async () => {
    for (let i = 0; i < 6; i++) await aFile(i % 2 ? 'A' : 'B', `f${i}.md`, sections(`F${i}`, 5), i)
    const models = [pretend({ before: () => Bun.sleep(20) }), pretend({ before: () => Bun.sleep(20) })]
    const runs = await Promise.all(models.map((m) => filler(m).run()))
    expect(runs[0]!.stored + runs[1]!.stored).toBe(30)
    expect(models[0]!.asked.length + models[1]!.asked.length).toBe(30)
    expect(models.every((m) => m.asked.length > 0)).toBe(true)

    await aFile('A', 'held.md', sections('Held', 1))
    await w.t.admin`update knowledge_files set vectors_until = now() + interval '4 minutes' where name = 'held.md'`
    expect(await filler(models[0]!).run()).toMatchObject({ stored: 0, ended: 'done' })
    await w.t.admin`update knowledge_files set vectors_until = now() - interval '1 second' where name = 'held.md'`
    expect(await filler(models[0]!).run()).toMatchObject({ stored: 1, files: 1 })
  })

  test('a second run of the same instance ends at once', async () => {
    await aFile('A', 'a.md', sections('A', 1))
    let second: Promise<unknown> | null = null
    const f = filler(pretend({ before: async () => void (second = f.run(), await second) }))
    expect(await f.run()).toMatchObject({ stored: 1, ended: 'done' })
    expect(await second!).toMatchObject({ stored: 0, ended: 'busy' })
  })

  test('text read again keeps its vectors: only what changed is computed', async () => {
    const id = await aFile('A', 'note.md', sections('Note', 5))
    const first = pretend()
    await filler(first).run()
    // a sentence changes, a section moves up, one is there twice, one goes
    const parts = sections('Note', 4).split('\n\n# ')
    await index('A', id, [parts[2]!.replace(/^/, '# '), parts[0]!, `# ${parts[1]!} Changed.`, `# ${parts[3]!}`, `# ${parts[3]!}`].join('\n\n'))
    expect(await state()).toEqual([{ name: 'note.md', model: null, held: false, chunks: 5, vectors: 4 }])
    const second = pretend()
    expect(await filler(second).run()).toMatchObject({ stored: 1, files: 1 })
    expect(second.asked).toEqual(['Note 2\nRule 2 of Note. Changed.'])
    // each passage has the vector of its own text
    const rows = await w.t.admin`select c.heading_text || E'\n' || c.text as text, v.embedding::text as embedding from knowledge_chunks c join knowledge_chunk_vectors v on v.chunk_id = c.id`
    expect(rows).toHaveLength(5)
    for (const r of rows) expect({ text: r.text, vector: numbers(r.embedding) }).toEqual({ text: r.text, vector: Array.from(vectorOf(r.text)) })
  })

  test('passages replaced while they are computed get no old vector, and the file is not taken for done', async () => {
    const id = await aFile('A', 'typed.md', sections('Before', 3))
    let typed = false
    const model = pretend({
      async before() {
        if (typed) return
        typed = true
        await index('A', id, sections('After', 2))
      },
    })
    expect(await filler(model).run()).toEqual({ stored: 2, without: 0, files: 1, ended: 'done' })
    expect(model.asked.filter((t) => t.startsWith('After'))).toHaveLength(2)
    expect(await state()).toEqual([{ name: 'typed.md', model: model.model, held: false, chunks: 2, vectors: 2 }])
    expect(await vectors()).toBe(2)
  })

  test('a file, a version or an organisation that goes takes its vectors along', async () => {
    const id = await aFile('A', 'gone.md', sections('Gone', 3))
    const other = await aFile('B', 'other.md', sections('Other', 2))
    await filler(pretend()).run()
    expect(await vectors()).toBe(5)
    await index('A', id, sections('Newer', 1), 2)
    expect(await vectors()).toBe(2)
    await filler(pretend()).run()
    expect(await vectors()).toBe(3)
    // what the purge job does (purge.ts)
    await w.t.db.withOrg(orgOf('A'), (tx) => tx.sql`delete from knowledge_files where id = ${id}`)
    expect(await vectors()).toBe(2)
    // deleted while it is computed
    const half = await aFile('A', 'half.md', sections('Half', 2))
    expect(await filler(pretend({ before: async () => void (await w.t.admin`update knowledge_files set status = 'deleted' where id = ${half}`, await w.t.admin`delete from knowledge_files where id = ${half}`) })).run()).toMatchObject({ stored: 0, ended: 'done' })
    expect((await w.t.admin`select distinct c.file_id from knowledge_chunk_vectors v join knowledge_chunks c on c.id = v.chunk_id`).map((r: { file_id: string }) => r.file_id)).toEqual([other])
  })

  test('another model fills in its vectors beside the old ones, which go with the last passage', async () => {
    await aFile('A', 'm.md', sections('M', EMBED_BATCH + 1))
    await filler(pretend()).run()
    const models = async () => (await w.t.admin`select model, count(*)::int as n from knowledge_chunk_vectors group by model order by model`) as Array<{ model: string; n: number }>
    const stopped = new AbortController()
    const next = pretend({ model: 'pretend@2:384', before: () => stopped.abort() })
    await filler(next).run({ signal: stopped.signal })
    expect(await models()).toEqual([{ model: 'pretend@1:384', n: EMBED_BATCH + 1 }, { model: 'pretend@2:384', n: EMBED_BATCH }])
    await filler(pretend({ model: 'pretend@2:384' })).run()
    expect(await models()).toEqual([{ model: 'pretend@2:384', n: EMBED_BATCH + 1 }])
  })

  test('an empty passage gets no vector and keeps nobody waiting', async () => {
    const id = await aFile('A', 'empty.md', sections('Some', 1))
    await w.t.admin`insert into knowledge_chunks (org_id, file_id, version, ordinal, heading_path, heading_text, text) select org_id, id, 1, 7, '{}', '', ${' \n\t '} from knowledge_files where id = ${id}`
    await aFile('A', 'nothing.md', '')
    const model = pretend()
    expect(await filler(model).run()).toEqual({ stored: 1, without: 0, files: 2, ended: 'done' })
    expect(model.asked).toEqual(['Some 1\nRule 1 of Some.'])
    expect((await state()).map((s) => [s.name, s.model !== null, s.vectors])).toEqual([['empty.md', true, 1], ['nothing.md', true, 0]])
  })

  test('a passage the model cannot read is left out, said once, and not asked again', async () => {
    await aFile('A', 'odd.md', sections('Odd', 3))
    lines.length = 0
    const model = pretend({ none: (t) => t.startsWith('Odd 2') })
    expect(await filler(model).run()).toEqual({ stored: 2, without: 1, files: 1, ended: 'done' })
    expect(model.asked.filter((t) => t.startsWith('Odd 2'))).toHaveLength(1)
    expect(lines.map((l) => [l.event, l.passages])).toEqual([['knowledge.embed_without', 1]])
    expect(JSON.stringify(lines)).not.toContain('Rule')
    expect((await state())[0]).toMatchObject({ model: model.model, vectors: 2 })
  })

  test('a model that cannot be asked, or gives none for anything: the file waits, and it is said once', async () => {
    await aFile('A', 'wait.md', sections('Wait', 2))
    lines.length = 0
    const away = filler(pretend({ before: () => Promise.reject(new EmbedUnavailable('the model could not be loaded')) }))
    expect(await away.run()).toMatchObject({ stored: 0, ended: 'unavailable' })
    expect(await away.run()).toMatchObject({ stored: 0, ended: 'unavailable' })
    expect(lines.map((l) => [l.event, l.reason])).toEqual([['knowledge.embed_unavailable', 'the model could not be loaded']])
    expect(await filler(pretend({ none: () => true })).run()).toMatchObject({ stored: 0, without: 0, ended: 'unavailable' })
    expect(await state()).toEqual([{ name: 'wait.md', model: null, held: false, chunks: 2, vectors: 0 }])
    expect(await filler(pretend()).run()).toMatchObject({ stored: 2, files: 1 })
  })

  test('files from before take only their part of the time, and a new one ends the rest', async () => {
    await aFile('A', 'old1.md', sections('Old1', 1), 60)
    await aFile('A', 'old2.md', sections('Old2', 1), 90)
    const at: Array<[string, number]> = []
    const model = pretend({ before: async (texts) => void (at.push([texts[0]!.split(' ')[0]!, performance.now()]), await Bun.sleep(200)) })
    const f = filler(model, { fillPercent: 20 })
    const run = f.run()
    await Bun.sleep(300)
    await aFile('A', 'fresh.md', sections('Fresh', 1))
    expect(await run).toMatchObject({ stored: 3, ended: 'done' })
    // four times as long as the 200 ms of work, but the new file came in between
    const when = Object.fromEntries(at)
    expect(at.map((x) => x[0])).toEqual(['Old1', 'Fresh', 'Old2'])
    expect(when.Old2! - when.Old1!).toBeGreaterThan(950)
    // the rest goes on into the next run
    await aFile('A', 'old3.md', sections('Old3', 1), 60)
    await aFile('A', 'old4.md', sections('Old4', 1), 60)
    expect(await f.run({ runMs: 100 })).toMatchObject({ stored: 1, ended: 'time' })
    expect(await f.run({ runMs: 100 })).toMatchObject({ stored: 0, ended: 'time' })
  })

  test('off: without a model, with the switch off, and for one organisation', async () => {
    await aFile('A', 'a.md', sections('A', 1))
    await aFile('B', 'b.md', sections('B', 1))
    const off = { stored: 0, without: 0, files: 0, ended: 'off' as const }
    expect(await filler(null).run()).toEqual(off)
    expect(await filler(pretend(), { enabled: () => false }).run()).toEqual(off)
    expect(await filler(pretend(), { enabled: (org) => org !== orgOf('A') }).run()).toMatchObject({ stored: 1, files: 1, ended: 'done' })
    expect((await state()).map((s) => [s.name, s.vectors, s.held])).toEqual([['a.md', 0, false], ['b.md', 1, false]])
  })

  test('another organisation sees no vector and stores none', async () => {
    await aFile('A', 'a.md', sections('A', 2))
    await filler(pretend()).run()
    const count = (side: Side) => w.t.db.withOrg(orgOf(side), async (tx) => Number((await tx.sql<{ n: number }>`select count(*)::int as n from knowledge_chunk_vectors`)[0]!.n))
    expect([await count('A'), await count('B')]).toEqual([2, 0])
    const foreign = w.t.db.withOrg(orgOf('B'), (tx) => tx.sql`insert into knowledge_chunk_vectors (chunk_id, org_id, model, embedding) select ${1}, ${orgOf('A')}, 'x', '{1}'`)
    await expect(Promise.resolve(foreign)).rejects.toThrow('row-level security')
  })

  // last: this database has no pgvector afterwards
  test('without pgvector nothing is computed', async () => {
    await aFile('A', 'a.md', sections('A', 1))
    await w.t.admin`drop extension vector cascade`
    const model = pretend()
    expect(await filler(model).run()).toMatchObject({ stored: 0, ended: 'off' })
    expect(model.asked).toEqual([])
  })
})
