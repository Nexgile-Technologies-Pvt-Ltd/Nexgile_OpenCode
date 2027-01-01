/**
 * REG-3: what a file says of itself, kept with it (`state_found` of knowledge_files), and the columns every list and
 * prompt shows its state from. `readState` runs where a text is written (`replaceChunks`) and where a file gets another
 * name; the job `knowledge.states` runs it for the files from before.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { KnowledgeDocumentState, KnowledgeDocumentStateName, KnowledgeStateMark, KnowledgeStatePlace } from '@nexgile/platform-client'
import type { JobContext, JobRegistry } from '../../jobs/registry.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { unbreakTags } from '../chunker.ts'
import { copiesOn } from '../copies/switch.ts'
import { countsInstead } from '../shared/rule.ts'
import { findState, startOf, STATE_READ_VERSION } from './find.ts'
import { statesOn } from './switch.ts'

/** Passages that hold the first page of any text, also of one with a heading over each line. */
const PASSAGES = 30

/** Reads the file's name and the start of its text for a state. Another state than before is a new question: "it is none" no longer answers it. */
export async function readState(tx: OrgTx, fileId: string): Promise<void> {
  if (!statesOn(tx.orgId)) return waitToBeRead(tx, fileId)
  // held: another name or text that comes meanwhile waits, and reads again after this
  const [file] = await tx.named('knowledge.states.name')<{ name: string }>`select name from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} for no key update`
  if (!file) return
  const passages = await tx.named('knowledge.states.start')<{ headingPath: string[]; text: string }>`
    select heading_path as "headingPath", text from knowledge_chunks where org_id = ${tx.orgId} and file_id = ${fileId} order by ordinal limit ${PASSAGES}`
  const found = findState(file.name, startOf(passages.map((p) => ({ headingPath: p.headingPath.map(unbreakTags), text: unbreakTags(p.text) }))))
  const asksAgain = tx.fragment`state_set = 'unknown' and ${found?.state ?? null}::text is not null and state_found is distinct from ${found?.state ?? null}::text`
  await tx.named('knowledge.states.read')`
    update knowledge_files set state_found = ${found?.state ?? null}::text, state_found_words = ${found?.words ?? null}::text, state_found_place = ${found?.place ?? null}::text,
      state_read = ${STATE_READ_VERSION}, state_set = case when ${asksAgain} then null else state_set end, state_set_version = case when ${asksAgain} then null else state_set_version end,
      state_set_by = case when ${asksAgain} then null else state_set_by end, state_set_at = case when ${asksAgain} then null else state_set_at end,
      document_state = case when ${asksAgain} then coalesce(state_source, 'unknown') else document_state end
    where id = ${fileId} and org_id = ${tx.orgId}`
}

/** The file's text is gone, and the words that came from it with it. */
export async function forgetState(tx: OrgTx, fileId: string): Promise<void> {
  await waitToBeRead(tx, fileId)
}

async function waitToBeRead(tx: OrgTx, fileId: string): Promise<void> {
  await tx.named('knowledge.states.forget')`
    update knowledge_files set state_found = null, state_found_words = null, state_found_place = null, state_read = 0
    where id = ${fileId} and org_id = ${tx.orgId} and (state_read <> 0 or state_found is not null)`
}

// ---- how it is shown ----

export interface StateRow {
  documentState: KnowledgeDocumentStateName
  stateSet: KnowledgeDocumentStateName | null
  stateSetVersion: number | null
  stateSetByName: string | null
  stateSetAt: Date | null
  stateWord: string | null
  stateFound: 'draft' | 'replaced' | null
  stateFoundWords: string | null
  stateFoundPlace: KnowledgeStatePlace | null
  supersededAt: Date | null
  /** The kill switch, as the row was read. */
  statesOn: boolean
}

/** The columns of a file `f` that `stateJson` shows, with the name of the person who set the state. */
export const STATE_COLUMNS = (tx: OrgTx) => tx.fragment`
  f.document_state as "documentState", f.state_set as "stateSet", f.state_set_version as "stateSetVersion", (select u.display_name from users u where u.id = f.state_set_by) as "stateSetByName",
  f.state_set_at as "stateSetAt", f.state_word as "stateWord", f.state_found as "stateFound", f.state_found_words as "stateFoundWords", f.state_found_place as "stateFoundPlace",
  f.superseded_at as "supersededAt", ${statesOn(tx.orgId)}::boolean as "statesOn"`

export const NO_STATE: KnowledgeDocumentState = { state: 'unknown', by: null, version: null, personName: null, at: null, word: null, found: null }

/** `isReplaced`: another file counts instead of it (REG-2), which a person said. */
export function stateJson(r: StateRow, isReplaced: boolean): KnowledgeDocumentState {
  if (isReplaced) return { ...NO_STATE, state: 'replaced', by: 'person', at: r.supersededAt?.toISOString() ?? null }
  if (!r.statesOn) return NO_STATE
  if (r.stateSet !== null) return { ...NO_STATE, state: r.stateSet, by: 'person', version: r.stateSetVersion, personName: r.stateSetByName?.slice(0, 200) ?? null, at: r.stateSetAt?.toISOString() ?? null }
  if (r.documentState !== 'unknown') return { ...NO_STATE, state: r.documentState, by: 'source', word: r.stateWord }
  return { ...NO_STATE, found: r.stateFound && r.stateFoundWords !== null && r.stateFoundPlace ? { state: r.stateFound, words: r.stateFoundWords, place: r.stateFoundPlace } : null }
}

/** Of these files, those that are a draft, valid or replaced, or look like a draft or a replaced one. */
export async function stateMarksOf(tx: OrgTx, fileIds: readonly string[]): Promise<Map<string, KnowledgeStateMark>> {
  if (fileIds.length === 0) return new Map()
  const rows = await tx.named('knowledge.states.marks')<{ id: string; state: KnowledgeStateMark['state']; likely: boolean }>`
    select m.id, m.state, m.likely from (
      select f.id,
        case when w.id is not null then 'replaced' when not ${statesOn(tx.orgId)} then null when f.document_state <> 'unknown' then f.document_state when f.state_set is null then f.state_found end as state,
        w.id is null and f.document_state = 'unknown' as likely
      from knowledge_files f
        left join knowledge_files w on w.id = f.superseded_by and w.org_id = f.org_id and w.status in ('ready', 'uploading', 'processing', 'held')
          and ${countsInstead(tx)} and ${copiesOn(tx.orgId)}
      where f.org_id = ${tx.orgId} and f.id = any(${textArray([...new Set(fileIds)])}::uuid[])) m
    where m.state is not null`
  return new Map(rows.map((r) => [r.id, { state: r.state, likely: r.likely }]))
}

// ---- the files from before ----

export const STATES_JOB = 'knowledge.states'
export const STATES_EVERY_SECONDS = 60
/** A run ends after this long; the next one goes on. */
export const STATES_RUN_MS = 45_000

/** Reads the files that wait, each at most once; answers how many. One that fails is left for the next run. */
export async function runStates(ctx: Pick<JobContext, 'db' | 'signal' | 'log'>, runMs = STATES_RUN_MS): Promise<number> {
  const until = performance.now() + runMs
  const leaveOut = { orgs: [] as string[], files: [] as string[] }
  let read = 0
  while (!ctx.signal.aborted && performance.now() < until) {
    const next = await waiting(ctx.db, leaveOut)
    if (!next) break
    if (!statesOn(next.orgId)) {
      leaveOut.orgs.push(next.orgId)
      continue
    }
    try {
      await ctx.db.withOrg(next.orgId, (tx) => readState(tx, next.fileId), { name: 'knowledge.states.read', files: 'platform' })
      read++
    } catch (err) {
      leaveOut.files.push(next.fileId)
      ctx.log.warn('A knowledge file could not be read for its state: the next run tries it again', { event: 'knowledge.state_failed', org_id: next.orgId, file_id: next.fileId, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return read
}

async function waiting(db: Pick<Db, 'system'>, leaveOut: { orgs: readonly string[]; files: readonly string[] }): Promise<{ orgId: string; fileId: string } | null> {
  const rows = await db.system(
    'knowledge.states',
    (tx) => tx.named('knowledge.states.waiting')<{ orgId: string; fileId: string }>`
      select org_id as "orgId", id as "fileId" from knowledge_files
      where status = 'ready' and state_read < ${STATE_READ_VERSION}
        and not (org_id = any(${`{${leaveOut.orgs.join()}}`}::uuid[])) and not (id = any(${`{${leaveOut.files.join()}}`}::uuid[]))
      order by state_read, updated_at desc limit 1`,
    { name: 'knowledge.states.waiting' },
  )
  return rows[0] ?? null
}

export function registerStatesJob(registry: JobRegistry): void {
  if (registry.has(STATES_JOB)) return
  registry.register(STATES_JOB, {
    samplePayload: {},
    schedule: { everySeconds: STATES_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const read = await runStates(ctx)
      if (read > 0) ctx.log.info('Knowledge files read for their state', { event: 'knowledge.states_read', files: read })
    },
  })
}
