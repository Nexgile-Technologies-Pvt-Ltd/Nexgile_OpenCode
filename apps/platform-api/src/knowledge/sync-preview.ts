/**
 * What a run of a connected source found before it copies anything (SRC-3.2, #899).
 *
 * - **The limits of a source** (`sourceMaxFiles`, `sourceMaxBytes`) are checked once, when everything is listed and has its
 *   place: a run that would pass one ends there (`source_max_files`, `source_max_bytes`) and copies nothing, instead of
 *   stopping somewhere in the middle with some of the files. A run that adds nothing goes on, also when a limit was lowered.
 *   Only a file whose size the listing did not say, or that grew since, can still meet the limit of bytes later (sync.ts).
 * - **A count** (`knowledge_sync_runs.preview`) is a full run that stops there and waits, `counted`, with its numbers in
 *   `found`. The same run goes on to copy once a person confirmed them (places.ts), so nothing is listed twice, and what
 *   changed at the source meanwhile comes with the next run, from the marker of this listing. It waits for
 *   `COUNT_KEPT_MS`; then it ends, and its list goes.
 *
 * The numbers add up: each original is counted once, to be copied or with the one reason it is left out for.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_PLACE_LIMITS, type KnowledgePlaceCount, type KnowledgePlaceNumbers } from '@nexgile/platform-client/schemas/knowledge-places'
import type { KnowledgeConfig } from './config.ts'
import { isKnowledgeContentType } from './limits.ts'
import { maxBytesOf, type FileLimits, type SourceFilters } from './sync-rules.ts'

/** The state of a source nobody confirmed yet (`knowledge_sources.state`), and of a run that waits for it. */
export const SOURCE_PREVIEW = 'preview'
export const RUN_COUNTED = 'counted'
export const COUNT_KEPT_MS = KNOWLEDGE_PLACE_LIMITS.countHours * 3_600_000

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

export async function roomAfter(tx: OrgTx, run: ListedRun): Promise<Room> {
  const [row] = await tx.named('knowledge.sync.room_after')<{ files: number; bytes: number; newFiles: number; newBytes: number }>`
    select here.files, here.bytes, coming.files as "newFiles", coming.bytes as "newBytes"
    from (
      select count(*)::int as files, coalesce(sum(v.size_bytes) filter (where v.object_id is not null), 0)::float8 as bytes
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

/** The limits a source would be over. */
export function overLimits(room: Room, config: Pick<KnowledgeConfig, 'sourceMaxFiles' | 'sourceMaxBytes'>): KnowledgePlaceCount['over'] {
  return [
    ...(room.newFiles > 0 && room.files > config.sourceMaxFiles ? [{ limit: 'files' as const, max: config.sourceMaxFiles, found: room.files }] : []),
    ...(room.newBytes > 0 && room.bytes > config.sourceMaxBytes ? [{ limit: 'bytes' as const, max: config.sourceMaxBytes, found: room.bytes }] : []),
  ]
}

/** What `knowledge_sync_runs.found` keeps of a count. */
export interface FoundNumbers {
  numbers: KnowledgePlaceNumbers
  room: Room
}

/** What an original of a type we do not read is, for people: their own words for it are the type of a web server. */
const FAMILIES: Readonly<Record<string, string>> = { image: 'picture', video: 'video', audio: 'sound' }

/** The numbers of a run that has everything listed and placed. */
export async function countFound(tx: OrgTx, run: ListedRun & { filters: SourceFilters }, limitOf: FileLimits): Promise<FoundNumbers> {
  const groups = await tx.named('knowledge.sync.count')<{ reason: string | null; type: string; files: number; bytes: number; unknown: number }>`
    select g.reason, g.type, count(*)::int as files, coalesce(sum(g.size), 0)::float8 as bytes, (count(*) filter (where g.size is null))::int as unknown
    from (
      select l.reason, (l.item->>'size')::float8 as size,
        case when l.reason is null or l.reason = 'too_large' then l.item->>'contentType'
          when l.reason = 'unsupported_type' and split_part(l.item->>'contentType', '/', 1) in ('image', 'video', 'audio') then split_part(l.item->>'contentType', '/', 1)
          else '' end as type
      from (
        -- one that a filter leaves out and that is here is also one of those that go (sync-tree.ts outcomeOf)
        select item, case when state = 'left_out' or action = 'withdraw' then error_code end as reason from knowledge_sync_items
        where org_id = ${tx.orgId} and run_id = ${run.runId} and (action = 'copy' or (action = 'withdraw' and error_code is not null))
      ) l
    ) g group by g.reason, g.type`
  const copy = { files: 0, bytes: 0 }
  let sizeUnknown = 0
  const types: KnowledgePlaceNumbers['types'] = []
  const leftOut = new Map<string, KnowledgePlaceNumbers['leftOut'][number]>()
  for (const row of groups) {
    const [files, bytes] = [Number(row.files), Number(row.bytes)]
    if (row.reason === null) {
      copy.files += files
      copy.bytes += bytes
      sizeUnknown += Number(row.unknown)
      if (isKnowledgeContentType(row.type)) types.push({ contentType: row.type, files, bytes })
      continue
    }
    const kind = row.reason === 'unsupported_type' ? (FAMILIES[row.type] ?? 'other') : null
    const maxBytes = row.reason === 'too_large' ? maxBytesOf(row.type, limitOf) : row.reason === 'filter_size' ? (run.filters.maxBytes ?? null) : null
    const key = JSON.stringify([row.reason, kind, maxBytes])
    const group = leftOut.get(key) ?? { reason: row.reason, kind, maxBytes, files: 0, bytes: 0 }
    leftOut.set(key, { ...group, files: group.files + files, bytes: group.bytes + bytes })
  }
  const [gone] = await tx.named('knowledge.sync.count_gone')<{ files: number }>`
    select count(*)::int as files from knowledge_files f
    where f.org_id = ${tx.orgId} and f.source_id = ${run.sourceId} and f.status <> 'deleted' and f.source_state = 'current' and f.source_missing is distinct from 'kept'
      and not exists (select 1 from knowledge_sync_items i where i.org_id = f.org_id and i.source_id = f.source_id and i.external_id = f.external_id and i.run_id = ${run.runId} and i.action = 'copy')`
  const most = <T extends { files: number; bytes: number }>(list: T[]) => list.sort((a, b) => b.files - a.files || b.bytes - a.bytes)
  const reasons = most([...leftOut.values()])
  const sum = (of: 'files' | 'bytes') => reasons.reduce((n, r) => n + r[of], copy[of])
  return {
    numbers: { files: sum('files'), bytes: sum('bytes'), copy, sizeUnknown, types: most(types), leftOut: reasons, gone: Number(gone!.files) },
    room: await roomAfter(tx, run),
  }
}

/** Everything is listed: the run waits, `counted`, for a person. The caller holds the run. */
export async function storeCount(tx: OrgTx, runId: string, found: FoundNumbers, now: Date): Promise<void> {
  await tx.named('knowledge.sync.counted')`
    update knowledge_sync_runs set state = ${RUN_COUNTED}, step = step + 1, holder = null, to_place = false, found = ${JSON.stringify(found)}::text::jsonb,
      counted_at = ${now}, progressed_at = ${now}, next_step_at = ${new Date(now.getTime() + COUNT_KEPT_MS)}
    where id = ${runId} and org_id = ${tx.orgId}`
}
