/**
 * REG-3: the state of a knowledge file as a person sets it and as its source says it.
 *
 * - What a person said counts before what the source says, and a new version of the file changes neither. `state_set_version`
 *   keeps which version it was said of.
 * - "Replaced by" another file is REG-2's `superseded_by`, so that both show and undo the same thing. Any other state a
 *   person sets makes the file count again.
 * - `document_state` is what follows from the two (`coalesce(state_set, state_source, 'unknown')`); each change writes it.
 * - An audit row has the state and the version, never the file's words.
 */
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeConnectionStates, KnowledgeConnectionStatesBody, KnowledgeFile, KnowledgeStateBody } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { tellKnowledgeChanged } from '../../specs/activity.ts'
import { decideCopies } from '../copies/store.ts'
import { copiesOn } from '../copies/switch.ts'
import { changeAuditActor, fileJson, lockKnowledge, requireFile, type KnowledgeActor } from '../files.ts'
import { cleanWords, keyOf, meaningOf, stateOfWords, type WordMap } from './words.ts'
import { nameOrder } from '../../text-search/name-order.ts'

/** What a person says of a file whose place they may change (`knowledge.manage`, asked by the route). */
export async function setState(tx: OrgTx, audit: AuditSink, actor: KnowledgeActor, fileId: string, body: KnowledgeStateBody): Promise<KnowledgeFile> {
  await lockKnowledge(tx)
  const file = await requireFile(tx, fileId, { lock: true })
  const by = body.state === 'replaced' ? body.replacedBy : undefined
  if (by !== undefined) {
    if (!copiesOn(tx.orgId)) throw new ApiError('feature_disabled', undefined, { details: { flag: 'specs.knowledge_copies' } })
    await decideCopies(tx, audit, actor, by, { decision: 'only_this', others: [fileId] })
  } else if (body.state !== 'replaced' && file.replacedBy) await decideCopies(tx, audit, actor, fileId, { decision: 'counts' })
  // the file that counts instead says it all
  const state = by === undefined ? body.state : null
  const [changed] = await tx.named('knowledge.states.set')<{ projectId: string | null }>`
    update knowledge_files set state_set = ${state}::text, document_state = coalesce(${state}::text, state_source, 'unknown'),
      state_set_version = case when ${state !== null} then current_version end, state_set_by = case when ${state !== null} then ${actor.userId}::uuid end, state_set_at = case when ${state !== null} then now() end
    where id = ${fileId} and org_id = ${tx.orgId} and (state_set is distinct from ${state}::text or (state_set is not null and state_set_version <> current_version))
    returning project_id as "projectId"`
  if (changed && (state !== null || by === undefined)) {
    await audit.record(
      {
        action: 'specs.knowledge.state_set',
        orgId: tx.orgId,
        actor: changeAuditActor(actor),
        target: { type: 'knowledge_file', id: fileId },
        outcome: 'success',
        details: { project_id: changed.projectId, state, version: file.currentVersion },
        requestId: actor.meta?.requestId ?? null,
        ip: actor.meta?.ip ?? null,
        userAgent: actor.meta?.userAgent ?? null,
      },
      tx,
    )
    await tellKnowledgeChanged(tx, changed.projectId)
  }
  return fileJson(await requireFile(tx, fileId))
}

// ---- what a source says ----

async function mapOf(tx: OrgTx, fileId: string): Promise<WordMap> {
  const [row] = await tx.named('knowledge.states.map_of_file')<{ map: WordMap }>`
    select c.state_map as map from knowledge_files f join knowledge_sources s on s.id = f.source_id and s.org_id = f.org_id join knowledge_connections c on c.id = s.connection_id and c.org_id = s.org_id
    where f.id = ${fileId} and f.org_id = ${tx.orgId}`
  return row?.map ?? {}
}

/** The words the source has for the state of the file's original now; undefined: it does not say, and what it said stays. Whether the file's state changed. */
export async function storeSourceWords(tx: OrgTx, fileId: string, words: readonly string[] | undefined): Promise<boolean> {
  if (words === undefined) return false
  const kept = cleanWords(words)
  const says = stateOfWords(kept, kept.length > 0 ? await mapOf(tx, fileId) : {})
  const [row] = await tx.named('knowledge.states.source_words')<{ changed: boolean }>`
    with before as (select id, document_state from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} for no key update)
    update knowledge_files f set state_words = array(select jsonb_array_elements_text((${{ w: kept }}::jsonb) -> 'w')), state_word = ${says?.word ?? null}::text, state_source = ${says?.state ?? null}::text,
      document_state = coalesce(f.state_set, ${says?.state ?? null}::text, 'unknown')
    from before b where f.id = b.id and f.org_id = ${tx.orgId}
    returning f.document_state <> b.document_state as changed`
  return row?.changed === true
}

const LISTED_WORDS = 100

/** The words of a connection's files and what each means, the most used first, then those an Admin mapped that no file carries. */
export async function connectionStates(tx: OrgTx, connectionId: string): Promise<KnowledgeConnectionStates> {
  const [connection] = await tx.named('knowledge.states.map')<{ map: WordMap }>`select state_map as map from knowledge_connections where id = ${connectionId} and org_id = ${tx.orgId}`
  if (!connection) throw new ApiError('not_found')
  const rows = await tx.named('knowledge.states.words')<{ word: string; files: number }>`
    select w.word, count(*)::int as files from knowledge_files f join knowledge_sources s on s.id = f.source_id and s.org_id = f.org_id cross join lateral unnest(f.state_words) as w (word)
    where f.org_id = ${tx.orgId} and s.connection_id = ${connectionId} and f.status <> 'deleted' group by w.word order by files desc, ${nameOrder(tx, tx.fragment`w.word`)} limit 1000`
  const words = new Map<string, { word: string; files: number }>()
  for (const { word, files } of rows) {
    const known = words.get(keyOf(word))
    if (known) known.files += files
    else if (words.size < LISTED_WORDS) words.set(keyOf(word), { word, files })
  }
  for (const [key, { word }] of Object.entries(connection.map)) if (!words.has(key)) words.set(key, { word, files: 0 })
  return { words: [...words.values()].map((w) => ({ ...w, ...meaningOf(w.word, connection.map) })) }
}

/** What an Admin says the words of a connection mean: it holds for the files that are here at once. Whether anything changed. */
export async function mapConnectionWords(tx: OrgTx, connectionId: string, body: KnowledgeConnectionStatesBody): Promise<{ changed: boolean; words: number; files: number }> {
  const map: WordMap = Object.fromEntries(body.words.map((w) => [keyOf(w.word), { word: w.word.replace(/\s+/gu, ' '), meaning: w.meaning }]))
  const [row] = await tx.named('knowledge.states.set_map')`
    update knowledge_connections set state_map = ${map as Record<string, unknown>}::jsonb, updated_at = now() where id = ${connectionId} and org_id = ${tx.orgId} and state_map <> ${map as Record<string, unknown>}::jsonb returning 1`
  if (!row) return { changed: false, words: body.words.length, files: 0 }
  // each different list of words once: many files carry the same ones
  const lists = await tx.named('knowledge.states.word_lists')<{ words: string[] }>`
    select distinct f.state_words as words from knowledge_files f join knowledge_sources s on s.id = f.source_id and s.org_id = f.org_id
    where f.org_id = ${tx.orgId} and s.connection_id = ${connectionId} and f.state_words is not null and cardinality(f.state_words) > 0`
  const says = lists.map(({ words }) => ({ words, ...(stateOfWords(words, map) ?? { word: null, state: null }) }))
  const files = await tx.named('knowledge.states.map_files')`
    update knowledge_files f set state_word = x.word, state_source = x.state, document_state = coalesce(f.state_set, x.state, 'unknown')
    from jsonb_to_recordset((${{ v: says }}::jsonb) -> 'v') as x (words text[], word text, state text), knowledge_sources s
    where f.org_id = ${tx.orgId} and s.id = f.source_id and s.org_id = f.org_id and s.connection_id = ${connectionId} and f.state_words = x.words and (f.state_source is distinct from x.state or f.state_word is distinct from x.word)
    returning 1`
  return { changed: true, words: body.words.length, files: files.length }
}
