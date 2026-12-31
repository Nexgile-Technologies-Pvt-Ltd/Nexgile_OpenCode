/**
 * RPO-16 step 1: the job `specs.comparisons.look` finds the features of two or three projects that may be the same.
 *
 * - The worker reads the text of each feature with the language model of the search by meaning (LNG-1) and keeps the vector
 *   (`feature_vectors`), so a later look reads only what changed. Then `candidatePairs` (score.ts) says which are alike.
 * - Without the model, while `specs.knowledge_meaning` is off, or when the model cannot be asked after some tries, words
 *   and names decide alone, and the look says so (`by_meaning`).
 * - A set of projects has one look. The pairs of the last one stay until the next has its own.
 *
 * Logs hold ids, counts and codes, never a name or a text.
 */
import { createJobQueue, type Db, type OrgTx } from '@nexgile/db'
import { COMPARISON_LIMITS } from '@nexgile/platform-client'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { EmbedUnavailable, type KnowledgeEmbedder } from '@nexgile/text-vectors/embedder'
import { vectorLiteral } from '../../knowledge/embed/fill.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import { featuresOf, meaningText, textKeyOf, type ReadFeature } from './features.ts'
import { candidatePairs, type CandidatePair, type ScoredSystem } from './score.ts'

export const COMPARISON_LOOK_JOB = 'specs.comparisons.look'
export const COMPARISON_LOOK_ATTEMPTS = 4
/** A look that says nothing for this long has died: somebody may start it again. */
export const STALE_LOOK_MS = 10 * 60_000
/** Texts given to the model at once: a few seconds of work, after which the page shows how far it is. */
const BATCH = 8

export interface ComparisonLookEnv {
  db: Db
  now: () => number
  /** Null: this deployment has no language model. */
  embedder: Pick<KnowledgeEmbedder, 'model' | 'embed'> | null
  /** The kill switch `specs.compare_systems`. */
  enabled: (orgId: string) => boolean
  /** That of the language model, `specs.knowledge_meaning`. */
  readsMeaning: (orgId: string) => boolean
}

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('a look for features that are the same is queued in the transaction of the request only')
    },
  }),
)

export interface LookRow {
  id: string
  state: 'looking' | 'done' | 'failed'
  error: string | null
  features: number
  read: number
  isByMeaning: boolean
  byName: string | null
  at: Date
  updatedAt: Date
}

/** Ids in the order in which a set of projects is stored. */
export const inOrder = (projectIds: readonly string[]): [string, string, string | null] => {
  const [a, b, c] = projectIds.toSorted()
  return [a!, b!, c ?? null]
}

export async function readLook(tx: OrgTx, projectIds: readonly string[], opts: { lock?: boolean } = {}): Promise<LookRow | null> {
  const [a, b, c] = inOrder(projectIds)
  const [row] = await tx.named('specs.comparisons.look')<LookRow>`
    select l.id, l.state, l.error, l.features, l.features_read as read, l.by_meaning as "isByMeaning", (select left(u.display_name, 200) from users u where u.id = l.created_by) as "byName", l.created_at as at, l.updated_at as "updatedAt"
    from feature_looks l where l.org_id = ${tx.orgId} and l.project_a = ${a} and l.project_b = ${b} and l.project_c is not distinct from ${c}::uuid
    ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** Looks in these projects, unless somebody's look is at work there. */
export async function startLook(tx: OrgTx, input: { projectIds: readonly string[]; userId: string; now: number }): Promise<void> {
  const [a, b, c] = inOrder(input.projectIds)
  const at = new Date(input.now)
  const [row] = await tx.named('specs.comparisons.look_start')<{ id: string }>`
    insert into feature_looks as l (id, org_id, project_a, project_b, project_c, created_by, created_at, updated_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${a}, ${b}, ${c}, ${input.userId}, ${at}, ${at})
    on conflict (org_id, project_a, project_b, project_c) do update
      set state = 'looking', error = null, features_read = 0, created_by = excluded.created_by, created_at = excluded.created_at, updated_at = excluded.updated_at, ended_at = null
      where l.state <> 'looking' or l.updated_at < ${new Date(input.now - STALE_LOOK_MS)}
    returning id`
  // the row says whether a look is at work, so nobody queues a second one
  if (!row) return
  await IN_TX.enqueue({ kind: COMPARISON_LOOK_JOB, payload: { lookId: row.id }, maxAttempts: COMPARISON_LOOK_ATTEMPTS }, tx)
}

// ── the job ─────────────────────────────────────────────────────────────────

interface StoredVector {
  documentId: string
  textKey: string
  embedding: number[] | null
}

const vectorsOf = (tx: OrgTx, projectIds: readonly string[], model: string) => tx.named('specs.comparisons.vectors')<StoredVector>`
  select document_id as "documentId", text_key as "textKey", embedding from feature_vectors
  where org_id = ${tx.orgId} and project_id = any(${uuidArray(projectIds)}::uuid[]) and model = ${model}`

/** Keeps vectors of documents that are still there. */
const keepVectors = (tx: OrgTx, model: string, at: Date, rows: ReadonlyArray<{ id: string; textKey: string; vector: Float32Array | null }>) => tx.named('specs.comparisons.vectors_keep')`
  insert into feature_vectors (org_id, document_id, project_id, model, text_key, embedding, created_at, updated_at)
  select d.org_id, d.id, d.project_id, ${model}, r.text_key, r.embedding::real[], ${at}, ${at}
  from jsonb_to_recordset((${{ rows: rows.map((r) => ({ id: r.id, text_key: r.textKey, embedding: r.vector && vectorLiteral(r.vector) })) }}::jsonb) -> 'rows') as r(id uuid, text_key text, embedding text)
    join spec_documents d on d.org_id = ${tx.orgId} and d.id = r.id
  on conflict (org_id, document_id) do update set model = excluded.model, text_key = excluded.text_key, embedding = excluded.embedding, updated_at = excluded.updated_at`

/** Whether the look is still wanted. */
const saveProgress = async (tx: OrgTx, lookId: string, read: number, features: number, at: Date): Promise<boolean> => {
  const rows = await tx.named('specs.comparisons.look_progress')`
    update feature_looks set features = ${features}, features_read = ${read}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${lookId} and state = 'looking' returning 1`
  return rows.length > 0
}

/** Stores what a look found; a feature that went meanwhile takes its pairs along. */
async function savePairs(tx: OrgTx, lookId: string, pairs: readonly CandidatePair[], isByMeaning: boolean, at: Date): Promise<void> {
  const done = await tx.named('specs.comparisons.look_done')`
    update feature_looks set state = 'done', error = null, by_meaning = ${isByMeaning}, updated_at = ${at}, ended_at = ${at} where org_id = ${tx.orgId} and id = ${lookId} and state = 'looking' returning 1`
  if (done.length === 0) return
  await tx.named('specs.comparisons.look_pairs_clear')`delete from feature_look_pairs where org_id = ${tx.orgId} and look_id = ${lookId}`
  const rows = pairs.map(({ a, b, score, why, shared }) => {
    const [first, second] = [a.feature, b.feature].toSorted()
    return { a: first, b: second, score, why, shared: shared.map((s) => s.slice(0, 300)) }
  })
  await tx.named('specs.comparisons.look_pairs')`
    insert into feature_look_pairs (org_id, look_id, feature_a, feature_b, score, why, shared)
    select ${tx.orgId}, ${lookId}, r.a, r.b, r.score, array(select jsonb_array_elements_text(r.why)), array(select jsonb_array_elements_text(r.shared))
    from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as r(a uuid, b uuid, score real, why jsonb, shared jsonb)
    where exists (select 1 from spec_documents d where d.org_id = ${tx.orgId} and d.id = r.a) and exists (select 1 from spec_documents d where d.org_id = ${tx.orgId} and d.id = r.b)`
}

const fail = (tx: OrgTx, lookId: string, error: string, at: Date) => tx.named('specs.comparisons.look_failed')`
  update feature_looks set state = 'failed', error = ${error}, updated_at = ${at}, ended_at = ${at} where org_id = ${tx.orgId} and id = ${lookId} and state = 'looking'`

type Read = ReadFeature & { vector: Float32Array | null }

/** The features with the vector of each, those the model has not read yet read now. Null: nobody wants the look any more. */
async function withMeaning(env: ComparisonLookEnv, orgId: string, lookId: string, systems: ReadonlyArray<{ id: string; features: ReadFeature[] }>, embedder: NonNullable<ComparisonLookEnv['embedder']>, signal: AbortSignal): Promise<Map<string, Float32Array | null> | null> {
  const all = systems.flatMap((s) => s.features)
  const stored = new Map((await env.db.withOrg(orgId, (tx) => vectorsOf(tx, systems.map((s) => s.id), embedder.model), { name: 'specs.comparisons.vectors' })).map((v) => [v.documentId, v]))
  const out = new Map<string, Float32Array | null>()
  const missing: Array<{ id: string; text: string; textKey: string }> = []
  for (const f of all) {
    const text = meaningText(f)
    const textKey = textKeyOf(text)
    const has = stored.get(f.id)
    if (has?.textKey === textKey) out.set(f.id, has.embedding && Float32Array.from(has.embedding))
    else missing.push({ id: f.id, text, textKey })
  }
  for (let from = 0; ; from += BATCH) {
    const wanted = await env.db.withOrg(orgId, (tx) => saveProgress(tx, lookId, out.size, all.length, new Date(env.now())), { name: 'specs.comparisons.progress' })
    if (!wanted) return null
    const batch = missing.slice(from, from + BATCH)
    if (batch.length === 0) return out
    const vectors = await embedder.embed('passage', batch.map((b) => b.text), { signal })
    const rows = batch.map(({ id, textKey }, i) => ({ id, textKey, vector: vectors[i] ?? null }))
    await env.db.withOrg(orgId, (tx) => keepVectors(tx, embedder.model, new Date(env.now()), rows), { name: 'specs.comparisons.keep' })
    for (const r of rows) out.set(r.id, r.vector)
  }
}

export async function runLook(env: ComparisonLookEnv, orgId: string, lookId: string, job: Pick<JobContext, 'attempt' | 'maxAttempts' | 'signal' | 'log'>): Promise<void> {
  const inOrg = <T>(name: string, run: (tx: OrgTx) => Promise<T>) => env.db.withOrg(orgId, run, { name: `specs.comparisons.${name}` })
  const last = job.attempt >= job.maxAttempts
  try {
    const projects = await inOrg('look_read', async (tx) => {
      const [row] = await tx.named('specs.comparisons.look_projects')<{ ids: string[] }>`
        select array_remove(array[l.project_a, l.project_b, l.project_c], null)::text[] as ids from feature_looks l where l.org_id = ${tx.orgId} and l.id = ${lookId} and l.state = 'looking'`
      return row?.ids ?? null
    })
    if (!projects) return
    if (!env.enabled(orgId)) return void (await inOrg('look_off', (tx) => fail(tx, lookId, 'paused', new Date(env.now()))))
    const systems: Array<{ id: string; features: ReadFeature[] }> = []
    for (const id of projects) systems.push({ id, features: await inOrg('features', (tx) => featuresOf(tx, id)) })

    let vectors: Map<string, Float32Array | null> | null = null
    if (env.embedder && env.readsMeaning(orgId)) {
      try {
        vectors = await withMeaning(env, orgId, lookId, systems, env.embedder, job.signal)
        if (!vectors) return
      } catch (err) {
        if (!(err instanceof EmbedUnavailable) || !last) throw err
        job.log.warn('The language model could not be asked: the look goes by words and names', { event: 'specs.comparisons.no_model', look_id: lookId })
      }
    }
    if (job.signal.aborted) return
    const scored: ScoredSystem[] = systems.map(({ id, features }) => ({ id, features: features.map((f): Read => ({ ...f, vector: vectors?.get(f.id) ?? null })) }))
    const pairs = await candidatePairs(scored, COMPARISON_LIMITS.pairs)
    const features = systems.reduce((n, s) => n + s.features.length, 0)
    await inOrg('look_save', async (tx) => {
      await saveProgress(tx, lookId, vectors?.size ?? 0, features, new Date(env.now()))
      await savePairs(tx, lookId, pairs, vectors !== null, new Date(env.now()))
    })
    job.log.info('Looked for features that are the same', { event: 'specs.comparisons.looked', look_id: lookId, features, pairs: pairs.length, by_meaning: vectors !== null })
  } catch (err) {
    if (last && !job.signal.aborted) await inOrg('look_failed', (tx) => fail(tx, lookId, 'internal', new Date(env.now())))
    throw err
  }
}

export function registerComparisonLook(registry: JobRegistry, envOf: () => ComparisonLookEnv): void {
  if (registry.has(COMPARISON_LOOK_JOB)) return
  registry.register(COMPARISON_LOOK_JOB, {
    samplePayload: { lookId: '00000000-0000-4000-8000-000000000001' },
    maxAttempts: COMPARISON_LOOK_ATTEMPTS,
    async handler(payload, ctx) {
      if (!ctx.orgId || typeof payload.lookId !== 'string') return
      await runLook(envOf(), ctx.orgId, payload.lookId, ctx)
    },
  })
}
