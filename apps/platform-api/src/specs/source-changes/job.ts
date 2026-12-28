/**
 * TRC-2: the job `knowledge.source_changed` (the worker, every 15 seconds): each file whose text, sources or replacement
 * changed (`knowledge_files.sources_due_at`, knowledge/version-texts.ts) is compared with what requirements quote from it.
 *
 * - The passage a quote stood in is followed from the version it was named or confirmed at (`requirement_sources.file_version`)
 *   to the text of today (passages.ts). `same`: the source moves on to today's version and nobody is told. `changed` and
 *   `gone`: the source stays at its version, and `requirement_source_files` has the words before and now.
 * - So a run that starts again, or runs twice, comes to the same result, and a change that is taken back closes its entry.
 * - Of a file that another one counts instead of (REG-2), the passage is looked for in that one. A source that is `same`
 *   there stays with its own file.
 * - The texts are compared outside of a transaction. Each page of results is written under the file's lock, and only while
 *   `sources_due_at` is what it was at the start: a version that came meanwhile wins, and the file is looked at again.
 * - `read_better`: the bytes are the same, only the text was read again.
 * - What is new is told in the transaction of the last page (tell.ts).
 * - Files of an organisation whose kill switch is off keep waiting.
 * - SRC-6: it compares every file, also one that few people read; `requirement_source_files` has the readers of its files.
 *
 * TRC-3: after them the files that were withdrawn, or came back (withdrawn.ts).
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { replacementsOf } from '../../knowledge/copies/store.ts'
import { knowledgeFilePassages } from '../../knowledge/text.ts'
import { replacedDue, versionPassages } from '../../knowledge/version-texts.ts'
import { headingsOf } from '../requirement-sources.ts'
import { IndexedText, passageOf, TextChange, type Followed, type KeptPassage, type QuotedPassage } from './passages.ts'
import { sourceChangesOn } from './switch.ts'
import { tellOfChanges, type TellEnv } from './tell.ts'
import { runWithdrawals } from './withdrawn.ts'

export const SOURCE_CHANGES_JOB = 'knowledge.source_changed'
export const SOURCE_CHANGES_EVERY_SECONDS = 15
/** A run ends after this long; the next one goes on. */
export const SOURCE_CHANGES_RUN_MS = 60_000
/** Sources read, compared and written at once. */
const PAGE = 200
/** Files that count one instead of the other, one after the other. */
const REPLACEMENTS = 10

type Database = Pick<Db, 'withOrg'>

export interface Compared {
  same: number
  changed: number
  gone: number
}

interface Texts {
  /** `sources_due_at` as the run found it. */
  due: string
  fileVersion: number
  now: { fileId: string; version: number; text: IndexedText }
}

/** The file that counts for one: itself, or the one that replaces it, directly or through others. */
async function countingFile(tx: OrgTx, fileId: string): Promise<string> {
  let at = fileId
  for (let i = 0; i < REPLACEMENTS; i++) {
    const next = (await replacementsOf(tx, [at])).get(at)
    if (!next || next.id === fileId) break
    at = next.id
  }
  return at
}

const dueAt = (tx: OrgTx) => tx.fragment`extract(epoch from sources_due_at)::text`

async function readTexts(tx: OrgTx, fileId: string): Promise<Texts | 'no_text' | null> {
  // before the text: one that is written from here on moves the time
  const [file] = await tx.named('knowledge.source_changes.file')<{ due: string; version: number }>`
    select ${dueAt(tx)} as due, current_version as version from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} and status = 'ready' and sources_due_at is not null`
  if (!file) return null
  const nowId = await countingFile(tx, fileId)
  const now = await knowledgeFilePassages(tx, nowId)
  if (!now) return (await done(tx, fileId, file.due)) ? 'no_text' : null
  return { due: file.due, fileVersion: file.version, now: { fileId: nowId, version: now.version, text: new IndexedText(now.passages) } }
}

const done = async (tx: OrgTx, fileId: string, due: string): Promise<boolean> =>
  (await tx.named('knowledge.source_changes.done')`update knowledge_files set sources_due_at = null where id = ${fileId} and org_id = ${tx.orgId} and ${dueAt(tx)} = ${due} returning 1`).length > 0

interface SourceToCompare extends QuotedPassage {
  id: string
  version: number
}

const readSources = (tx: OrgTx, fileId: string, after: string) => tx.named('knowledge.source_changes.sources')<SourceToCompare>`
  select r.id, r.quote, r.heading_path as "headingPath", r.file_version as version, s.passage, s.passage_key as "passageKey"
  from requirement_sources r left join requirement_source_files s on s.source_id = r.id and s.org_id = r.org_id
  where r.org_id = ${tx.orgId} and r.file_id = ${fileId} and r.removed_at is null and r.quote is not null and r.file_version is not null and r.id > ${after}::uuid
  order by r.id limit ${PAGE}`

/** Whether two versions of a file hold the same bytes. */
async function sameBytes(tx: OrgTx, fileId: string, a: number, b: number): Promise<boolean> {
  const rows = await tx.named('knowledge.source_changes.bytes')`
    select 1 from knowledge_versions x join knowledge_versions y on y.file_id = x.file_id and y.org_id = x.org_id and y.sha256 = x.sha256
      join knowledge_files f on f.id = x.file_id and f.org_id = x.org_id
    where x.org_id = ${tx.orgId} and x.file_id = ${fileId} and x.version = ${a} and y.version = ${b} and f.document_id is null`
  return rows.length > 0
}

/** The texts a run follows passages from, each read once. */
class Before {
  private readonly changes = new Map<number, Promise<{ change: TextChange; readBetter: boolean }>>()

  constructor(
    private readonly db: Database,
    private readonly orgId: string,
    private readonly fileId: string,
    private readonly texts: Texts,
  ) {}

  of(version: number) {
    let change = this.changes.get(version)
    if (!change) this.changes.set(version, (change = this.read(version)))
    return change
  }

  private async read(version: number) {
    const { fileId, texts } = this
    const isOwn = texts.now.fileId === fileId
    return this.db.withOrg(
      this.orgId,
      async (tx) => {
        // the version of today was only read again, or its text is what another file counts instead of
        const before = version !== texts.fileVersion ? await versionPassages(tx, { fileId, version }) : isOwn ? null : ((await knowledgeFilePassages(tx, fileId))?.passages ?? null)
        return { change: new TextChange(before && new IndexedText(before), texts.now.text), readBetter: isOwn && (await sameBytes(tx, fileId, version, texts.fileVersion)) }
      },
      { name: 'knowledge.source_changes.before', files: 'platform' },
    )
  }
}

interface Result {
  id: string
  from: number
  state: Followed['state']
  /** Whether the source moves on to today's version. */
  moves: boolean
  kept: KeptPassage | null
  followed: Followed
  readBetter: boolean
}

function compare(source: SourceToCompare, change: TextChange, isOwn: boolean, readBetter: boolean): Result {
  const followed = change.follow(source)
  const own = (): KeptPassage | null => (source.passage && source.passageKey ? { headingPath: source.headingPath, passage: source.passage, passageKey: source.passageKey } : change.before && passageOf(change.before, source))
  return { id: source.id, from: source.version, state: followed.state, moves: followed.state === 'same' && isOwn, kept: followed.state === 'same' && isOwn ? followed : own(), followed, readBetter: readBetter && followed.state !== 'same' }
}

/** Writes a page of results; false when the file changed since the run began. */
async function store(tx: OrgTx, env: TellEnv, fileId: string, texts: Texts, results: readonly Result[], isLast: boolean): Promise<boolean> {
  const locked = await tx.named('knowledge.source_changes.lock')`
    select 1 from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} and status = 'ready' and ${dueAt(tx)} = ${texts.due} for no key update`
  if (locked.length === 0) return false
  if (results.length > 0) {
    const rows = results.map(({ id, from, state, moves, kept, followed, readBetter }) => {
      const now = followed.state === 'changed' ? followed.now : null
      return {
        id, from, state, moves, better: readBetter,
        path: moves ? headingsOf(kept!.headingPath) : null, passage: kept?.passage ?? null, key: kept?.passageKey ?? null,
        was: followed.state === 'same' ? null : followed.was, now_path: now && headingsOf(now.headingPath), now_passage: now?.passage ?? null, now_key: now?.passageKey ?? null,
        now_quote: followed.state === 'changed' ? followed.quote : null,
      }
    })
    const { fileId: nowId, version } = texts.now
    await tx.named('knowledge.source_changes.store')`
      with given as materialized (
        select g.*, r.project_id from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as g (id uuid, "from" int, state text, moves boolean, better boolean, path jsonb, passage text, key text,
          was text, now_path jsonb, now_passage text, now_key text, now_quote text)
        join requirement_sources r on r.id = g.id and r.org_id = ${tx.orgId} and r.file_id = ${fileId} and r.file_version = g."from" and r.removed_at is null
      ),
      moved as (
        update requirement_sources r set file_version = ${version}, heading_path = array(select jsonb_array_elements_text(g.path))
        from given g where r.id = g.id and r.org_id = ${tx.orgId} and g.moves
          and (r.file_version <> ${version} or r.heading_path <> array(select jsonb_array_elements_text(g.path)))
      )
      insert into requirement_source_files as s (source_id, org_id, project_id, file_id, passage, passage_key, state, read_better, was, now_file_id, now_version, now_heading_path, now_passage, now_key, now_quote, changed_at)
      select id, ${tx.orgId}, project_id, ${fileId}, passage, key, state, better, was, case when state <> 'same' then ${nowId}::uuid end, case when state <> 'same' then ${version}::int end,
        case when now_path is not null then array(select jsonb_array_elements_text(now_path)) end, now_passage, now_key, now_quote, case when state <> 'same' then now() end
      from given order by id
      on conflict (source_id) do update set file_id = excluded.file_id, passage = excluded.passage, passage_key = excluded.passage_key, state = excluded.state, read_better = excluded.read_better,
        was = excluded.was, now_file_id = excluded.now_file_id, now_version = excluded.now_version, now_heading_path = excluded.now_heading_path, now_passage = excluded.now_passage,
        now_key = excluded.now_key, now_quote = excluded.now_quote, checked_at = now(),
        -- what still says the same is not a new change
        changed_at = case when s.state = excluded.state and s.read_better = excluded.read_better and s.now_file_id is not distinct from excluded.now_file_id and s.now_key is not distinct from excluded.now_key
          then s.changed_at else excluded.changed_at end,
        told_at = case when s.state = excluded.state and s.read_better = excluded.read_better and s.now_file_id is not distinct from excluded.now_file_id and s.now_key is not distinct from excluded.now_key
          then s.told_at end`
  }
  if (!isLast) return true
  if (!(await done(tx, fileId, texts.due))) return false
  await tellOfChanges(tx, env, { fileId })
  return true
}

/** Compares what requirements quote from one file with its text of today; null when there was nothing to do, or it changed meanwhile. */
export async function compareSources(db: Database, orgId: string, fileId: string, env: TellEnv = {}): Promise<Compared | null> {
  // what this file counts instead of is looked at after it, each file in its own turn
  await db.withOrg(orgId, (tx) => replacedDue(tx, [fileId]), { name: 'knowledge.source_changes.replaced', files: 'platform' })
  const texts = await db.withOrg(orgId, (tx) => readTexts(tx, fileId), { name: 'knowledge.source_changes.texts', files: 'platform' })
  if (texts === null) return null
  const out: Compared = { same: 0, changed: 0, gone: 0 }
  if (texts === 'no_text') return out
  const before = new Before(db, orgId, fileId, texts)
  let after = '00000000-0000-0000-0000-000000000000'
  for (;;) {
    const sources = await db.withOrg(orgId, (tx) => readSources(tx, fileId, after), { name: 'knowledge.source_changes.sources', files: 'platform' })
    const results: Result[] = []
    for (const source of sources) {
      const { change, readBetter } = await before.of(source.version)
      results.push(compare(source, change, texts.now.fileId === fileId, readBetter))
    }
    const isLast = sources.length < PAGE
    if (!(await db.withOrg(orgId, (tx) => store(tx, env, fileId, texts, results, isLast), { name: 'knowledge.source_changes.store', files: 'platform' }))) return null
    for (const r of results) out[r.state]++
    if (isLast) return out
    after = sources.at(-1)!.id
  }
}

async function waiting(db: Pick<Db, 'system'>, leaveOut: { orgs: readonly string[]; files: readonly string[] }): Promise<{ orgId: string; fileId: string } | null> {
  const rows = await db.system(
    'knowledge.source_changed',
    (tx) => tx.named('knowledge.source_changes.waiting')<{ orgId: string; fileId: string }>`
      select org_id as "orgId", id as "fileId" from knowledge_files
      where sources_due_at is not null and status = 'ready'
        and not (org_id = any(${`{${leaveOut.orgs.join()}}`}::uuid[])) and not (id = any(${`{${leaveOut.files.join()}}`}::uuid[]))
      order by sources_due_at limit 1`,
    { name: 'knowledge.source_changes.waiting' },
  )
  return rows[0] ?? null
}

/** Compares the files that wait, each at most once; answers how many, and what became of their sources. One that fails is left for the next run. */
export async function runSourceChanges(ctx: Pick<JobContext, 'db' | 'signal' | 'log'>, runMs = SOURCE_CHANGES_RUN_MS, env: TellEnv = {}): Promise<Compared & { files: number }> {
  const until = performance.now() + runMs
  const leaveOut = { orgs: [] as string[], files: [] as string[] }
  const out = { files: 0, same: 0, changed: 0, gone: 0 }
  while (!ctx.signal.aborted && performance.now() < until) {
    const next = await waiting(ctx.db, leaveOut)
    if (!next) break
    if (!sourceChangesOn(next.orgId)) {
      leaveOut.orgs.push(next.orgId)
      continue
    }
    leaveOut.files.push(next.fileId)
    try {
      const compared = await compareSources(ctx.db, next.orgId, next.fileId, env)
      if (!compared) continue
      out.files += 1
      for (const state of ['same', 'changed', 'gone'] as const) out[state] += compared[state]
    } catch (err) {
      ctx.log.warn('What requirements quote from a knowledge file could not be compared with its text: the next run tries it again', { event: 'knowledge.source_changes_failed', org_id: next.orgId, file_id: next.fileId, error: err instanceof Error ? err.name : 'error' })
    }
  }
  return out
}

export function registerSourceChangesJob(registry: JobRegistry, env: TellEnv = {}): void {
  if (registry.has(SOURCE_CHANGES_JOB)) return
  registry.register(SOURCE_CHANGES_JOB, {
    samplePayload: {},
    schedule: { everySeconds: SOURCE_CHANGES_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const compared = await runSourceChanges(ctx, SOURCE_CHANGES_RUN_MS, env)
      if (compared.files > 0) ctx.log.info('What requirements quote compared with the knowledge files', { event: 'knowledge.source_changes', ...compared })
      const told = await runWithdrawals(ctx, SOURCE_CHANGES_RUN_MS, env)
      if (told.withdrawn + told.returned > 0) ctx.log.info('People were told of withdrawn knowledge files', { event: 'knowledge.withdrawals_told', ...told })
    },
  })
}
