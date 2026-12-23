/**
 * What a run of a connected source found before it copies anything (SRC-3.2, #899).
 *
 * - **The limits of a source** (`sourceMaxFiles`, `sourceMaxBytes`) are checked once, when everything is listed and has its
 *   place: a run that would pass one ends there (`source_max_files`, `source_max_bytes`) and copies nothing, instead of
 *   stopping somewhere in the middle with some of the files. A run that adds nothing goes on, also when a limit was lowered.
 *   Only a file whose size the listing did not say, or that grew since, can still meet the limit of bytes later (sync.ts).
 * - **A count** (`knowledge_sync_runs.preview`) is a full run that stops there and waits, `counted`, with its numbers in
 *   `found`. The same run goes on to copy once a person confirmed them (connections/choose.ts), so nothing is listed twice, and what
 *   changed at the source meanwhile comes with the next run, from the marker of this listing. It waits for
 *   `COUNT_KEPT_MS`; then it ends, and its list goes.
 *
 * SRC-11: of a source that keeps the text only (`at_source`) the bytes are those of the texts that were read. How long the text of
 * a file is nobody knows before it is read, so such a run is not refused for them; copying stops when the limit is reached.
 *
 * The numbers add up: each original is counted once, to be copied or with the one reason it is left out for.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_PLACE_LIMITS, type KnowledgeSourcePreview } from '@nexgile/platform-client'
import type { KnowledgeConfig } from './config.ts'
import { AT_SOURCE } from './originals.ts'
import { maxBytesOf, type FileLimits, type SourceFilters } from './sync-rules.ts'

/** The state of a source nobody confirmed yet (`knowledge_sources.state`), and of a run that waits for it. */
export const SOURCE_PREVIEW = 'preview'
export const RUN_COUNTED = 'counted'
export const COUNT_KEPT_MS = KNOWLEDGE_PLACE_LIMITS.previewHours * 3_600_000

interface ListedRun {
  runId: string
  sourceId: string
}

/** What the source holds once the run copied all it wants to, and what of it is new. */
export interface Room {
  files: number
  bytes: number
  newFiles: number
  newBytes: number
}

/** The bytes that a file of a source (`f`, with its current version `v`) takes here: its stored original, or its text only. */
export const bytesHere = (tx: OrgTx) => tx.fragment`case when v.original_ref is not null then case when f.status in ('failed', 'refused') then 0 else coalesce(v.text_bytes, 0) end when v.object_id is null then 0 else v.size_bytes end`

export async function roomAfter(tx: OrgTx, run: ListedRun): Promise<Room> {
  const [row] = await tx.named('knowledge.sync.room_after')<{ files: number; bytes: number; newFiles: number; newBytes: number }>`
    select here.files, here.bytes, coming.files as "newFiles", coming.bytes as "newBytes"
    from (
      select count(*)::int as files, coalesce(sum(${bytesHere(tx)}), 0)::float8 as bytes
      from knowledge_files f left join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
      where f.org_id = ${tx.orgId} and f.source_id = ${run.sourceId} and f.status <> 'deleted'
    ) here cross join (
      select (count(*) filter (where f.id is null))::int as files, coalesce(sum((i.item->>'size')::float8 - case when v.object_id is null then 0 else v.size_bytes end), 0)::float8 as bytes
      from knowledge_sync_items i
        left join knowledge_files f on f.org_id = i.org_id and f.source_id = i.source_id and f.external_id = i.external_id and f.status <> 'deleted'
        left join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
      where i.org_id = ${tx.orgId} and i.run_id = ${run.runId} and i.state = 'pending' and i.action = 'copy'
    ) coming`
  const { files, bytes, newFiles, newBytes } = row!
  return { files: Number(files) + Number(newFiles), bytes: Number(bytes) + Number(newBytes), newFiles: Number(newFiles), newBytes: Number(newBytes) }
}

/** The limits a source would be over. `originals`: whether they are copied, or stay at the source (SRC-11). */
export const overLimits = (room: Room, config: Pick<KnowledgeConfig, 'sourceMaxFiles' | 'sourceMaxBytes'>, originals: string): Array<'files' | 'bytes'> => [
  ...(room.newFiles > 0 && room.files > config.sourceMaxFiles ? ['files' as const] : []),
  ...(originals !== AT_SOURCE && room.newBytes > 0 && room.bytes > config.sourceMaxBytes ? ['bytes' as const] : []),
]

/** What `knowledge_sync_runs.found` keeps of a count. */
export interface FoundNumbers extends Pick<KnowledgeSourcePreview, 'files' | 'leftOut' | 'sizeUnknown' | 'gone'> {
  room: Room
}

/** What an original of a type we do not read is, for people: their own words for it are the type of a web server. */
const FAMILIES: Readonly<Record<string, string>> = { image: 'picture', video: 'video', audio: 'sound' }

/** The numbers of a run that has everything listed and placed. */
export async function countFound(tx: OrgTx, run: ListedRun & { filters: SourceFilters }, limitOf: FileLimits): Promise<FoundNumbers> {
  const groups = await tx.named('knowledge.sync.count')<{ reason: string | null; type: string; attached: boolean; files: number; bytes: number; unknown: number }>`
    select g.reason, g.type, g.attached, count(*)::int as files, coalesce(sum(g.size), 0)::float8 as bytes, (count(*) filter (where g.size is null))::int as unknown
    from (
      select l.reason, (l.item->>'size')::float8 as size, l.reason is null and l.item->>'attachedTo' is not null as attached,
        case when l.reason is null or l.reason = 'too_large' then coalesce(l.item->>'contentType', '')
          when l.reason = 'unsupported_type' and split_part(l.item->>'contentType', '/', 1) in ('image', 'video', 'audio') then split_part(l.item->>'contentType', '/', 1)
          else '' end as type
      from (
        -- one that a filter leaves out and that is here is also one of those that go (sync-tree.ts outcomeOf)
        select item, case when state = 'left_out' or action = 'withdraw' then error_code end as reason from knowledge_sync_items
        where org_id = ${tx.orgId} and run_id = ${run.runId} and (action = 'copy' or (action = 'withdraw' and error_code is not null))
      ) l
    ) g group by g.reason, g.type, g.attached`
  const files: FoundNumbers['files'] = []
  let sizeUnknown = 0
  const leftOut = new Map<string, FoundNumbers['leftOut'][number]>()
  for (const row of groups) {
    const numbers = { files: Number(row.files), bytes: Number(row.bytes) }
    if (row.reason === null) {
      sizeUnknown += Number(row.unknown)
      files.push({ attached: row.attached, contentType: row.type, ...numbers })
      continue
    }
    const kind = row.reason === 'unsupported_type' ? (FAMILIES[row.type] ?? 'other') : null
    const maxBytes = row.reason === 'too_large' ? maxBytesOf(row.type, limitOf) : row.reason === 'filter_size' ? (run.filters.maxBytes ?? null) : null
    const key = JSON.stringify([row.reason, kind, maxBytes])
    const group = leftOut.get(key) ?? { reason: row.reason, kind, maxBytes, files: 0, bytes: 0 }
    leftOut.set(key, { ...group, files: group.files + numbers.files, bytes: group.bytes + numbers.bytes })
  }
  const [gone] = await tx.named('knowledge.sync.count_gone')<{ files: number }>`
    select count(*)::int as files from knowledge_files f
    where f.org_id = ${tx.orgId} and f.source_id = ${run.sourceId} and f.status <> 'deleted' and f.source_state = 'current' and f.source_missing is distinct from 'kept'
      and not exists (select 1 from knowledge_sync_items i where i.org_id = f.org_id and i.source_id = f.source_id and i.external_id = f.external_id and i.run_id = ${run.runId} and i.action = 'copy')`
  const most = <T extends { files: number; bytes: number }>(list: T[]) => list.sort((a, b) => b.files - a.files || b.bytes - a.bytes)
  return { files: most(files), leftOut: most([...leftOut.values()]), sizeUnknown, gone: Number(gone!.files), room: await roomAfter(tx, run) }
}

/** Everything is listed: the run waits, `counted`, for a person. The caller holds the run. */
export async function storeCount(tx: OrgTx, runId: string, found: FoundNumbers, now: Date): Promise<void> {
  await tx.named('knowledge.sync.counted')`
    update knowledge_sync_runs set state = ${RUN_COUNTED}, step = step + 1, holder = null, to_place = false, found = ${JSON.stringify(found)}::text::jsonb,
      counted_at = ${now}, progressed_at = ${now}, next_step_at = ${new Date(now.getTime() + COUNT_KEPT_MS)}
    where id = ${runId} and org_id = ${tx.orgId}`
}
