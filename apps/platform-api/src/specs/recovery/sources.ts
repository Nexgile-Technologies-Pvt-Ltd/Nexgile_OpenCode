/**
 * SOU-1 (docs/specs/recovery-runs.md#what-a-run-reads): what a long run reads beside the code. Its answers get the project's knowledge
 * files and copied tickets, as the person who started the run may read them in the chat, and before they begin a list of these with what
 * each is about and how far it counts, those first that belong to the area. The order in which they are believed is
 * `@nexgile/spec-model/source-trust`, the same everywhere.
 *
 * - **Whose rights:** those of the person that the run works for, asked again for each answer. A file that they may not open, that its
 *   label keeps from the model, or that is in somebody's private area is not in the list, and no tool finds it.
 * - **Which belong to an area:** the search is asked with the words of its files (source-words.ts), as an agent would ask it. The others
 *   follow in the order in which they count, since a handbook in another language than the code has none of its words.
 * - **How much:** the list has a line for each of at most `SHOWN` files, and says how many more there are. No text of a file is in it but
 *   the first words of the passages that were found.
 *
 * Nothing here logs a name or a word of a file.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_IMAGE_CONTENT_TYPES, KNOWLEDGE_MESSAGE_CONTENT_TYPES, type KnowledgeFileStatus, type RecoveryFileKind } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { compareSources, type ToldSource } from '@nexgile/spec-model/source-trust'
import { BLOCK_HEADING_SQL } from '@nexgile/file-readers/transcript-text'
import { isOpenTo, knowledgeReadScopes, readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { unbreakTags } from '../../knowledge/chunker.ts'
import { fileFolderPaths } from '../../knowledge/folders.ts'
import type { KnowledgeRetriever } from '../../knowledge/retrieve.ts'
import { inScopes } from '../../knowledge/shared/rule.ts'
import { stateMarksOf } from '../../knowledge/states/read.ts'
import { trustOf } from '../../knowledge/trust/read.ts'
import { validityMarksOf } from '../../knowledge/validity/store.ts'
import { withdrawnOf } from '../../knowledge/withdrawals/store.ts'
import { droppedProposal, stateOf } from '../../trackers/mapping.ts'
import { mappingOf } from '../../trackers/mappings.ts'
import { trackersOf } from '../../trackers/store.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { writtenDay } from './source-words.ts'
import { compareNames } from '../../text-search/name-order.ts'

/** Files of a project that are looked at; the newest of more are left to the search. */
const FILES_LOOKED_AT = 5_000
/** Files that a list names, and tickets. */
export const SHOWN = { files: 40, tickets: 30 } as const
/** The beginning of a file, where it says from when it is. */
const BEGIN_CHARS = 600
const ABOUT_CHARS = 180
const FOUND_CHARS = 200
/** A copy with more tickets is asked for the words of their titles alone. */
const TICKET_TEXTS_SEARCHED = 5_000

export type SourceKind = RecoveryFileKind

/** A knowledge file as a run counts it. */
export interface RunFile {
  id: string
  name: string
  kind: SourceKind
  /** The project's own; else the organisation's. */
  ofProject: boolean
  /** Of what is written in it; empty: nobody knows. */
  languages: string[]
  /** The day it is from: what it says itself, else its last change. `written`: it says so. */
  day: string
  written: boolean
  told: ToldSource
  /** What a person or Nexgile wrote about it. */
  description: string | null
  status: KnowledgeFileStatus
}

const KINDS: ReadonlyArray<[SourceKind, readonly string[]]> = [
  ['picture', KNOWLEDGE_IMAGE_CONTENT_TYPES],
  ['email', KNOWLEDGE_MESSAGE_CONTENT_TYPES],
  ['transcript', ['text/vtt', 'application/x-subrip']],
  ['drawing', ['application/vnd.ms-visio.drawing.main+xml', 'application/vnd.jgraph.mxfile']],
  ['table', ['text/csv', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.oasis.opendocument.spreadsheet']],
  ['slides', ['application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.oasis.opendocument.presentation']],
]

export function sourceKindOf(row: { contentType: string | null; note: boolean; recorded: boolean }): SourceKind {
  if (row.recorded) return 'recording'
  if (row.note) return 'note'
  return KINDS.find(([, types]) => types.includes(row.contentType ?? ''))?.[0] ?? 'document'
}

/** What people and the files themselves say of these files: their level, whether they hold now, and which are drafts, replaced or withdrawn. */
async function marksOf(tx: OrgTx, ids: readonly string[]): Promise<(id: string) => ToldSource> {
  const [levels, states, periods, withdrawn] = [await trustOf(tx, ids), await stateMarksOf(tx, ids), await validityMarksOf(tx, ids), await withdrawnOf(tx, ids)]
  return (id) => {
    const [level, state, period] = [levels.get(id), states.get(id), periods.get(id)]
    return {
      kind: 'file',
      ...(level ? { level } : {}),
      ...(state?.state === 'draft' ? { draft: true } : {}),
      // what only looks replaced is said so, and still counts: nobody has confirmed it
      ...(state?.state === 'replaced' && !state.likely ? { replaced: true } : {}),
      ...(withdrawn.has(id) ? { withdrawn: true } : {}),
      ...(period ? { holds: period.holds } : {}),
    }
  }
}

/** The name of each of these files and how it counts, for words of it that an answer names. The caller knows that the person may read them. */
export async function toldOfFiles(tx: OrgTx, ids: readonly string[]): Promise<Map<string, { name: string; told: ToldSource }>> {
  if (ids.length === 0) return new Map()
  const marks = await marksOf(tx, ids)
  const rows = await tx.named('specs.recovery.sources.names')<{ id: string; name: string }>`select id, name from knowledge_files where org_id = ${tx.orgId} and id = any(${`{${ids.join()}}`}::uuid[])`
  return new Map(rows.map((r) => [r.id, { name: r.name, told: marks(r.id) }]))
}

/**
 * Every file of the project, and of the organisation that counts in it, that the person may read and that was read: those that count
 * first, by `compareSources`, then by name. `withUnread`: also those whose text is not there (yet), for the page of a run.
 */
export async function filesOf(tx: OrgTx, who: { userId: string; projectId: string }, opts: { withUnread?: boolean } = {}): Promise<RunFile[]> {
  const scopes = await knowledgeReadScopes(tx, who.userId, who.projectId)
  if (!scopes.org && !scopes.projectId) return []
  return tx.readFilesAs({ userId: who.userId }, async () => {
    const rows = await tx.named('specs.recovery.sources.files')<{
      id: string
      name: string
      ofProject: boolean
      languages: string[]
      description: string | null
      contentType: string | null
      note: boolean
      recorded: boolean
      changedAt: Date
      begin: string | null
      status: KnowledgeFileStatus
    }>`
      select f.id, f.name, f.status, f.project_id is not null as "ofProject", case when f.language is null then f.languages else array[f.language] end as languages, f.description,
        v.content_type as "contentType", f.kind = 'note' as note, coalesce(v.source_modified_at, v.uploaded_at, f.updated_at) as "changedAt",
        exists (select 1 from knowledge_recordings r where r.org_id = f.org_id and r.file_id = f.id and r.version = f.current_version) as recorded,
        (select left(c.text, ${BEGIN_CHARS}) from knowledge_chunks c where c.org_id = f.org_id and c.file_id = f.id order by c.ordinal limit 1) as begin
      from knowledge_files f left join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
      where f.org_id = ${tx.orgId} and (f.status = 'ready' or (${opts.withUnread === true} and f.status <> 'deleted')) and ${inScopes(tx, scopes)} and ${isOpenTo(tx, who.userId)}
      order by f.project_id is null, f.updated_at desc, f.id limit ${FILES_LOOKED_AT}`
    const marks = await marksOf(tx, rows.map((r) => r.id))
    const today = new Date().toISOString().slice(0, 10)
    return rows
      .map(({ changedAt, begin, contentType, note, recorded, ...r }): RunFile => {
        const written = writtenDay(r.name, unbreakTags(begin ?? ''), today)
        const day = written ?? changedAt.toISOString().slice(0, 10)
        return {
          ...r,
          kind: sourceKindOf({ contentType, note, recorded }),
          day,
          written: written !== null,
          told: { ...marks(r.id), date: day },
        }
      })
      .sort((a, b) => compareSources(a.told, b.told) || compareNames(a.name, b.name))
  })
}

/** Which of these files the person may read in the project. */
export async function readableOf(tx: OrgTx, who: { userId: string; projectId: string }, ids: readonly string[]): Promise<Set<string>> {
  const scopes = await knowledgeReadScopes(tx, who.userId, who.projectId)
  if (ids.length === 0 || (!scopes.org && !scopes.projectId)) return new Set()
  return tx.readFilesAs({ userId: who.userId }, async () => {
    const rows = await tx.named('specs.recovery.sources.readable')<{ id: string }>`
      select f.id from knowledge_files f where f.org_id = ${tx.orgId} and f.id = any(${`{${ids.join()}}`}::uuid[]) and f.status <> 'deleted' and ${inScopes(tx, scopes)} and ${isOpenTo(tx, who.userId)}`
    return new Set(rows.map((r) => r.id))
  })
}

/** What a list says of a file beyond what `filesOf` knows: read for the few that are shown. */
export interface FileFacts {
  folder: string[]
  /** Characters of its text, about. */
  chars: number
  pages: number | null
  /** Seconds of a recording. */
  seconds: number | null
  /** What it is about: its description, else its first headings. */
  about: string
}

const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
const cut = (s: string, max: number) => {
  const chars = Array.from(s)
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join('')}…`
}

/** The headings that say what a file is about: the first level that has more than one, without the times of a transcript. */
function headingsSaid(rows: ReadonlyArray<{ one: string | null; two: string | null }>): string {
  const level = (of: 'one' | 'two') => [...new Set(rows.flatMap((r) => (r[of] ? [oneLine(r[of])] : [])))]
  const first = level('one')
  return (first.length > 1 || first.length + level('two').length === first.length ? first : level('two')).join('; ')
}

export async function factsOf(tx: OrgTx, files: readonly RunFile[]): Promise<Map<string, FileFacts>> {
  const out = new Map<string, FileFacts>()
  if (files.length === 0) return out
  const ids = textArray(files.map((f) => f.id))
  const folders = await fileFolderPaths(tx, files.map((f) => f.id))
  const sizes = await tx.named('specs.recovery.sources.sizes')<{ id: string; chars: number; pages: number | null; seconds: number | null }>`
    select f.id, coalesce(sum(char_length(c.text)), 0)::float8 as chars, max(c.page) as pages,
      (select r.seconds from knowledge_recordings r where r.org_id = f.org_id and r.file_id = f.id and r.version = f.current_version) as seconds
    from knowledge_files f left join knowledge_chunks c on c.org_id = f.org_id and c.file_id = f.id
    where f.org_id = ${tx.orgId} and f.id = any(${ids}::uuid[]) group by f.org_id, f.id`
  const headings = await tx.named('specs.recovery.sources.headings')<{ id: string; one: string | null; two: string | null }>`
    select id, one, two from (
      select c.file_id as id, c.heading_path[1] as one, c.heading_path[2] as two, min(c.ordinal) as at, row_number() over (partition by c.file_id order by min(c.ordinal)) as n
      from knowledge_chunks c where c.org_id = ${tx.orgId} and c.file_id = any(${ids}::uuid[]) and coalesce(c.heading_path[1], '') !~ ${BLOCK_HEADING_SQL} and coalesce(c.heading_path[2], '') !~ ${BLOCK_HEADING_SQL}
      group by c.file_id, c.heading_path[1], c.heading_path[2]) h
    where n <= 40 order by id, at`
  const byFile = Map.groupBy(headings, (h) => h.id)
  for (const s of sizes) {
    const said = files.find((f) => f.id === s.id)!.description ?? headingsSaid(byFile.get(s.id) ?? [])
    out.set(s.id, { folder: folders.get(s.id) ?? [], chars: s.chars, pages: s.pages, seconds: s.seconds, about: cut(oneLine(redactSecretsInText(said)), ABOUT_CHARS) })
  }
  return out
}

/** A passage that the search found for the words of an area. */
export interface FoundPassage {
  heading: string
  words: string
}

export interface RunTicket {
  trackerId: string
  key: string
  title: string
  type: string
  status: string
  day: string
  told: ToldSource
  /** Words of the area that are in it. */
  hits: number
}

export interface AreaSources {
  /** Those of the area first, then the others in the order in which they count. */
  files: Array<RunFile & FileFacts & { found: FoundPassage[] }>
  /** Files that are not in the list. */
  moreFiles: number
  tickets: RunTicket[]
  moreTickets: number
}

export const NO_SOURCES: AreaSources = { files: [], moreFiles: 0, tickets: [], moreTickets: 0 }

/** A ticket as `ToldSource` knows it, by the mapping of its copied project. */
async function toldByMapping(tx: OrgTx, tracker: Parameters<typeof mappingOf>[1]) {
  const state = stateOf((await mappingOf(tx, tracker)).mapping)
  return (t: { statusId: string; status: string; category: 'todo' | 'doing' | 'done' | null; resolution: string | null; changedOn: Date }): ToldSource & { date: string } => {
    const is = state(t)
    const ticket = is === 'canceled' || (t.resolution !== null && droppedProposal(t.resolution)) ? 'dropped' : is === 'done' ? 'done' : 'open'
    return { kind: 'ticket', ticket, date: t.changedOn.toISOString().slice(0, 10) }
  }
}

/** Where a copied ticket is, and how it counts, for words of it or of one of its comments that an answer names (`id`: the row of either). */
export async function toldOfTicket(tx: OrgTx, projectId: string, id: string): Promise<{ trackerId: string; key: string; told: ToldSource } | null> {
  const [row] = await tx.named('specs.recovery.sources.ticket')<{ trackerId: string; key: string; statusId: string; status: string; category: 'todo' | 'doing' | 'done' | null; resolution: string | null; changedOn: Date }>`
    select tracker_id as "trackerId", key, status_id as "statusId", status, category, facts->>'resolution' as resolution, changed_on as "changedOn" from tracker_items
    where org_id = ${tx.orgId} and id = coalesce((select c.item_id from tracker_comments c where c.org_id = ${tx.orgId} and c.id = ${id}), ${id}::uuid)`
  const tracker = row && (await trackersOf(tx, projectId)).find((t) => t.id === row.trackerId)
  return tracker ? { trackerId: row.trackerId, key: row.key, told: (await toldByMapping(tx, tracker))(row) } : null
}

/** The tickets that the project has copied, those first that have the most of these words. */
export async function ticketsOf(tx: OrgTx, projectId: string, words: readonly string[], limit: number): Promise<{ tickets: RunTicket[]; all: number }> {
  const found: RunTicket[] = []
  let all = 0
  for (const tracker of await trackersOf(tx, projectId)) {
    // (a word of a path has letters only, so nothing in it is a sign of the pattern)
    const rows = await tx.named('specs.recovery.sources.tickets')<{ key: string; title: string; type: string; status: string; statusId: string; category: 'todo' | 'doing' | 'done' | null; resolution: string | null; changedOn: Date; hits: number; total: number }>`
      with counted as (select count(*)::int as total from tracker_items where org_id = ${tx.orgId} and tracker_id = ${tracker.id} and state = 'here')
      select key, title, type, status, status_id as "statusId", category, facts->>'resolution' as resolution, changed_on as "changedOn", total,
        (select coalesce(sum(case when strpos(lower(title), w) > 0 then 3 when total <= ${TICKET_TEXTS_SEARCHED} and strpos(lower(body), w) > 0 then 1 else 0 end), 0)::int from unnest(${textArray(words)}::text[]) w) as hits
      from tracker_items, counted where org_id = ${tx.orgId} and tracker_id = ${tracker.id} and state = 'here'
      order by hits desc, changed_on desc, external_id desc limit ${limit}`
    if (rows.length === 0) continue
    all += rows[0]!.total
    const toldOf = await toldByMapping(tx, tracker)
    for (const row of rows) {
      const told = toldOf(row)
      found.push({ key: row.key, title: oneLine(redactSecretsInText(row.title)), type: row.type, status: row.status, trackerId: tracker.id, day: told.date, told, hits: row.hits })
    }
  }
  return { tickets: found.sort((a, b) => b.hits - a.hits || (a.day < b.day ? 1 : a.day > b.day ? -1 : 0)).slice(0, limit), all }
}

/** Whose rights hold, and what the switches leave. */
export interface SourceReader {
  userId: string
  projectId: string
  knowledge: boolean
  tickets: boolean
}

/** What an area gets of all that people wrote; `retriever` absent: nothing is searched for its words. */
export async function sourcesOfArea(tx: OrgTx, retriever: KnowledgeRetriever | undefined, who: SourceReader, words: readonly string[]): Promise<AreaSources> {
  const files = who.knowledge ? await filesOf(tx, who) : []
  const byId = new Map(files.map((f) => [f.id, f]))
  const found = new Map<string, FoundPassage[]>()
  if (files.length > 0 && words.length > 0 && retriever) {
    const { hits } = await retriever.searchCounting(tx, { projectId: who.projectId, viewerId: who.userId, query: words.join(' '), limit: 20, match: 'any', include: [], maxChars: 20 * FOUND_CHARS })
    for (const hit of hits) {
      if (!byId.has(hit.fileId)) continue
      const passage = { heading: oneLine(hit.headingPath.join(' › ')), words: cut(oneLine(hit.snippet), FOUND_CHARS) }
      found.set(hit.fileId, [...(found.get(hit.fileId) ?? []), passage])
    }
  }
  const chosen = [...[...found.keys()].map((id) => byId.get(id)!), ...files.filter((f) => !found.has(f.id))].slice(0, SHOWN.files)
  // SRC-6.3: a file whose source could not say just now who may open it is not named either
  const open = await readableKnowledgeFiles(tx, who.userId, chosen.map((f) => f.id), { inProject: who.projectId, whenUnchecked: 'leave_out' })
  const shown = chosen.filter((f) => open.has(f.id))
  const facts = await factsOf(tx, shown)
  const { tickets, all } = who.tickets ? await ticketsOf(tx, who.projectId, words, SHOWN.tickets) : { tickets: [], all: 0 }
  return {
    files: shown.map((f) => ({ ...f, ...facts.get(f.id)!, found: found.get(f.id) ?? [] })),
    moreFiles: Math.max(0, files.length - chosen.length),
    tickets,
    moreTickets: all - tickets.length,
  }
}
