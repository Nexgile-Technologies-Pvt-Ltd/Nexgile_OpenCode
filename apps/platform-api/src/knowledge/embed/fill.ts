/**
 * LNG-1.2: gives each passage of Knowledge its vector (`knowledge_chunk_vectors`, migration 0175), by the job
 * `knowledge.embed` on the worker. One job serves new files and those from before the search by meaning: a look takes the
 * file changed last that still misses vectors (`vectors_model` null), computes a few of its passages, stores them, and
 * looks again. So a file just uploaded comes next, whatever else is waiting, and what is stored is never computed again,
 * after a restart either. A file is `ready` and found by words all the while. Of the files of the last day the short ones
 * go first (SIZES): a manual of 900 pages takes most of an hour, and what was uploaded with it would wait behind it.
 *
 * - The job runs every 15 seconds and goes on for up to 50; one run at a time in an instance. Several workers share the
 *   files: each holds one for a few minutes (`vectors_until`), and one that died gives it back by that.
 * - Files older than FRESH_MINUTES get KNOWLEDGE_EMBED_FILL_PERCENT of the time: after their passages the job rests, and
 *   ends the rest when a file is uploaded.
 * - Another model (EMBEDDING_MODEL) starts every file again; the old vectors go when a file has all the new ones.
 * - A passage without text gets none; one the model cannot read is left out with a warning, and is found by words.
 *   When the model cannot be asked at all, the run ends and the next one tries again.
 *
 * It does nothing without pgvector, or while the switch `specs.knowledge_meaning` is off. The files come from
 * `db.system('knowledge.embed')` (ids only; src/SYSTEM_DB_USES.md); texts are read and vectors stored in a transaction of
 * their organisation. Logs hold ids, counts and reasons, never a text or a name.
 */
import { readVectorSupport, type Db, type OrgTx } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import type { Counter, Histogram } from '../../observability/metrics.ts'
import { unbreakTags } from '../chunker.ts'
import { EmbedClosed, EmbedUnavailable, type KnowledgeEmbedder } from '@nexgile/text-vectors/embedder'
import { passageInput } from '@nexgile/text-vectors/model'

export const EMBED_JOB = 'knowledge.embed'
export const EMBED_EVERY_SECONDS = 15
/** A run ends after this long; the next one goes on. */
export const EMBED_RUN_MS = 50_000
/** Passages between two looks for a newer file: about ten seconds of the longest ones. */
export const EMBED_BATCH = 16
/** A file that became ready within this time is computed without a rest. */
export const FRESH_MINUTES = 15
/** Passages up to which files of the last day are of one size: they go by size, and the newest of a size comes first. */
export const SIZES = [64, 256, 1024] as const
/** A worker holds a file for this long at most. */
const HOLD_MINUTES = 5
/** While resting, a newer file is looked for this often. */
const LOOK_MS = 3000
/** A model that cannot be asked is said once in this time, not with every run. */
const SAY_AGAIN_MS = 10 * 60_000

export interface EmbedFillDeps {
  /** Null: this deployment has no model (config.ts), and nothing is computed. */
  embedder: Pick<KnowledgeEmbedder, 'model' | 'embed'> | null
  /** The kill switch `specs.knowledge_meaning`, for everyone and for one organisation. */
  enabled(orgId?: string): boolean
  /** Part of the time files from before may take, 1 to 100. */
  fillPercent: number
  metrics?: { passages: Pick<Counter, 'inc'>; seconds: Pick<Histogram, 'observe'> }
}

export interface FillResult {
  stored: number
  /** Passages the model gives no vector for. */
  without: number
  files: number
  /** `done`: nothing is left; `time`: the next run goes on; `off`: no model, no pgvector, or the switch; `busy`: a run of this instance is still going. */
  ended: 'done' | 'time' | 'off' | 'busy' | 'unavailable'
}

interface Claimed {
  orgId: string
  fileId: string
  fresh: boolean
}

type RunContext = Pick<JobContext, 'db' | 'signal' | 'log'>

/** Takes the next file that misses vectors for this worker, the short ones of the last day first, or null when there is none. */
async function claimFile(db: Pick<Db, 'system'>, input: { freshOnly: boolean; without: readonly string[] }): Promise<Claimed | null> {
  const rows = await db.system(
    'knowledge.embed',
    (tx) => tx.named('knowledge.embed.claim')<Claimed>`
      update knowledge_files set vectors_until = now() + make_interval(mins => ${HOLD_MINUTES})
      where id = (
        select f.id from knowledge_files f
        where f.status = 'ready' and f.vectors_model is null
          and (f.vectors_until is null or f.vectors_until < now())
          and (not ${input.freshOnly} or f.updated_at > now() - make_interval(mins => ${FRESH_MINUTES}))
          and not (f.org_id = any(${`{${input.without.join()}}`}::uuid[]))
        order by case when f.updated_at < now() - interval '1 day' then ${SIZES.length + 1}
            else width_bucket(coalesce((select c.ordinal from knowledge_chunks c where c.file_id = f.id order by c.version desc, c.ordinal desc limit 1), 0), ${`{${SIZES.join()}}`}::int[]) end,
          f.updated_at desc
        limit 1 for no key update skip locked
      )
      returning org_id as "orgId", id as "fileId", updated_at > now() - make_interval(mins => ${FRESH_MINUTES}) as fresh`,
    { name: 'knowledge.embed.claim' },
  )
  return rows[0] ?? null
}

/** Whether pgvector is there. The files another model filled in start again. */
async function prepare(db: Pick<Db, 'system'>, model: string): Promise<boolean> {
  return db.system(
    'knowledge.embed',
    async (tx) => {
      if ((await readVectorSupport(tx.sql)).state !== 'ready') return false
      await tx.named('knowledge.embed.other_model')`
        update knowledge_files set vectors_model = null, vectors_until = null
        where id = any(array(select id from knowledge_files where status = 'ready' and (vectors_model < ${model} or vectors_model > ${model}) limit 5000 for no key update skip locked))`
      return true
    },
    { name: 'knowledge.embed.prepare' },
  )
}

interface Passage {
  id: string
  headingText: string
  text: string
}

async function missingPassages(tx: OrgTx, fileId: string, model: string, leftOut: readonly string[]): Promise<Passage[]> {
  return tx.named('knowledge.embed.missing')<Passage>`
    select c.id::text as id, c.heading_text as "headingText", c.text
    from knowledge_chunks c
    where c.org_id = ${tx.orgId} and c.file_id = ${fileId} and c.text ~ '[^[:space:]]'
      and not (c.id = any(${`{${leftOut.join()}}`}::bigint[]))
      and not exists (select 1 from knowledge_chunk_vectors v where v.chunk_id = c.id and v.model = ${model})
    order by c.ordinal limit ${EMBED_BATCH}`
}

/** Stores the vectors of passages that are still there, and gives the file back. */
async function store(tx: OrgTx, fileId: string, model: string, vectors: ReadonlyArray<{ id: string; vector: Float32Array }>): Promise<number> {
  const rows = vectors.map((v) => ({ id: v.id, embedding: vectorLiteral(v.vector) }))
  const stored = await tx.named('knowledge.embed.store')`
    insert into knowledge_chunk_vectors (chunk_id, org_id, model, embedding)
    select c.id, c.org_id, ${model}, r.embedding::real[]
    from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as r(id bigint, embedding text)
    join knowledge_chunks c on c.id = r.id and c.org_id = ${tx.orgId}
    for key share of c
    on conflict do nothing
    returning 1`
  await release(tx, fileId)
  return stored.length
}

/** A real[] as PostgreSQL reads it; nine digits give every float32 back. */
export function vectorLiteral(v: Float32Array): string {
  return `{${Array.from(v, (x) => Number(x.toPrecision(9))).join()}}`
}

async function release(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('knowledge.embed.release')`update knowledge_files set vectors_until = null where id = ${fileId} and org_id = ${tx.orgId}`
}

/**
 * Marks the file as done when it is: its passages may have been replaced since they were read. The lock comes first, so
 * that the look at the passages after it sees what the holder of the lock before us wrote.
 */
async function finishFile(tx: OrgTx, fileId: string, model: string, leftOut: readonly string[]): Promise<boolean> {
  const locked = await tx.named('knowledge.embed.lock')`select 1 from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} and status = 'ready' for no key update`
  if (locked.length === 0) return true // gone or read again: the next look finds it if it has to
  if ((await missingPassages(tx, fileId, model, leftOut)).length > 0) {
    await release(tx, fileId)
    return false
  }
  await tx.named('knowledge.embed.done')`update knowledge_files set vectors_model = ${model}, vectors_until = null where id = ${fileId} and org_id = ${tx.orgId}`
  await tx.named('knowledge.embed.old')`
    delete from knowledge_chunk_vectors v using knowledge_chunks c
    where c.id = v.chunk_id and c.file_id = ${fileId} and v.org_id = ${tx.orgId} and v.model <> ${model}`
  return true
}

export interface EmbedFiller {
  run(ctx: RunContext, options?: { runMs?: number }): Promise<FillResult>
}

export function createEmbedFiller(deps: EmbedFillDeps): EmbedFiller {
  let running = false
  /** After older files' passages: not before this (performance.now()), over the runs of this instance. */
  let restUntil = 0
  let saidAt = Number.NEGATIVE_INFINITY
  /** Passages the model gave no vector for, by file, until the file is done. */
  const leftOut = new Map<string, string[]>()

  async function fill(ctx: RunContext, embedder: Pick<KnowledgeEmbedder, 'model' | 'embed'>, runMs: number): Promise<FillResult> {
    const { model } = embedder
    const out: FillResult = { stored: 0, without: 0, files: 0, ended: 'done' }
    const until = performance.now() + runMs
    const without: string[] = []
    if (!(await prepare(ctx.db, model))) return { ...out, ended: 'off' }
    for (;;) {
      if (ctx.signal.aborted || performance.now() >= until) return { ...out, ended: 'time' }
      const resting = performance.now() < restUntil
      const claimed = await claimFile(ctx.db, { freshOnly: resting, without })
      if (!claimed) {
        if (!resting) return out
        await Bun.sleep(Math.max(0, Math.min(LOOK_MS, restUntil - performance.now(), until - performance.now())))
        continue
      }
      const { orgId, fileId } = claimed
      if (!deps.enabled(orgId)) {
        without.push(orgId)
        await ctx.db.withOrg(orgId, (tx) => release(tx, fileId), { name: 'knowledge.embed.release', files: 'platform' })
        continue
      }
      const skipped = leftOut.get(fileId) ?? []
      const passages = await ctx.db.withOrg(orgId, (tx) => missingPassages(tx, fileId, model, skipped), { name: 'knowledge.embed.missing', files: 'platform' })
      if (passages.length === 0) {
        if (await ctx.db.withOrg(orgId, (tx) => finishFile(tx, fileId, model, skipped), { name: 'knowledge.embed.done', files: 'platform' })) {
          leftOut.delete(fileId)
          out.files += 1
        }
        continue
      }
      const started = performance.now()
      let vectors: Array<Float32Array | null>
      try {
        vectors = await embedder.embed('passage', passages.map((p) => passageInput(unbreakTags(p.headingText), unbreakTags(p.text))), { signal: ctx.signal })
        // a passage without a vector is the passage's fault only if the model reads another text
        if (vectors.includes(null) && !(await embedder.embed('passage', ['ok'], { signal: ctx.signal }))[0]) throw new EmbedUnavailable('the model gives no vectors')
      } catch (err) {
        await ctx.db.withOrg(orgId, (tx) => release(tx, fileId), { name: 'knowledge.embed.release', files: 'platform' })
        if (!(err instanceof EmbedUnavailable)) throw err
        if (err instanceof EmbedClosed) return { ...out, ended: 'time' }
        if (performance.now() - saidAt > SAY_AGAIN_MS) {
          saidAt = performance.now()
          ctx.log.warn('No vectors can be computed: search by meaning misses new files until it works again', { event: 'knowledge.embed_unavailable', reason: err.message })
        }
        return { ...out, ended: 'unavailable' }
      }
      const took = performance.now() - started
      const found = passages.flatMap((p, i) => (vectors[i] ? [{ id: p.id, vector: vectors[i] }] : []))
      const none = passages.filter((_, i) => !vectors[i])
      if (none.length > 0) {
        leftOut.set(fileId, [...skipped, ...none.map((p) => p.id)])
        ctx.log.warn('The model gives no vector for passages of a file, which are found by words only', { event: 'knowledge.embed_without', org_id: orgId, file_id: fileId, passages: none.length })
      }
      out.stored += await ctx.db.withOrg(orgId, (tx) => store(tx, fileId, model, found), { name: 'knowledge.embed.store', files: 'platform' })
      out.without += none.length
      deps.metrics?.passages.inc({ result: 'stored' }, found.length)
      if (none.length > 0) deps.metrics?.passages.inc({ result: 'none' }, none.length)
      deps.metrics?.seconds.observe({}, took / 1000 / passages.length)
      if (!claimed.fresh) restUntil = performance.now() + took * (100 / deps.fillPercent - 1)
    }
  }

  return {
    async run(ctx, options = {}) {
      if (!deps.embedder || !deps.enabled()) return { stored: 0, without: 0, files: 0, ended: 'off' }
      if (running) return { stored: 0, without: 0, files: 0, ended: 'busy' }
      running = true
      try {
        return await fill(ctx, deps.embedder, options.runMs ?? EMBED_RUN_MS)
      } finally {
        running = false
      }
    },
  }
}

export function registerEmbedJob(registry: JobRegistry, deps: EmbedFillDeps): void {
  if (registry.has(EMBED_JOB)) return
  const filler = createEmbedFiller(deps)
  registry.register(EMBED_JOB, {
    samplePayload: {},
    schedule: { everySeconds: EMBED_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const r = await filler.run(ctx)
      if (r.stored + r.without > 0) ctx.log.info('Passages got their vectors', { event: 'knowledge.embedded', passages: r.stored, without: r.without, files: r.files, ended: r.ended })
    },
  })
}
