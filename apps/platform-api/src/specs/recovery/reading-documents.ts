/**
 * WHL-1: the documents that the readers of a run get beside the code (docs/specs/recovery-runs.md, "The tree"): what the
 * project's Knowledge holds, and the guides that stand in its repositories.
 *
 * Everybody who reads the project's documents sees the tree, with the names of its sources and what they say. So a file that
 * only some people may open is not read for it, not even for one of them, and the tree says how many there are, without a name.
 *
 * A file that says nothing about now (replaced, withdrawn, over or not begun yet: `standingOf`, SOU-1) is not read. The project's
 * own files come first. The organisation's own may be about anything, so only a part of what a run reads is theirs.
 *
 * Of a large Knowledge so many files are looked at (`FILES`). Those that somebody left out take no other one's place, and how many
 * were not looked at is counted and said with the rest that is not read (#2520).
 */
import type { OrgTx } from '@nexgile/db'
import { CHAT_CONNECTION_KINDS, MEETING_CONNECTION_KINDS, TRACKER_CONNECTION_KINDS, type RecoverySourceKind, type RecoveryStartRead, type RecoveryTreeRead } from '@nexgile/platform-client'
import { standingOf } from '@nexgile/spec-model/source-trust'
import { isOpenTo, knowledgeReadScopes, NOBODY } from '../../knowledge/authz.ts'
import { modelOfJobs } from '../../knowledge/labels/model.ts'
import { countsInstead, inScopes } from '../../knowledge/shared/rule.ts'
import { standsApart } from '../../knowledge/source-kind.ts'
import type { TreeFile } from '../design-docs/tree-cache.ts'
import { uuidArray } from '../work-items/rules.ts'
import { READ_LIMITS, type DocumentToRead } from './read-parts.ts'
import { toldOfFiles } from './sources.ts'
import { nameOrder } from '../../text-search/name-order.ts'

/** Files that are looked at to choose from. The tree says how many more there are. */
export const FILES = 20_000
/** Files that are not ready for the same reason and are named one by one. While a whole folder is being read in, one row says it. */
const NOT_READY_NAMED = 10
/** The part of what a run reads that the organisation's own files may take. */
const ORG_PART = 0.25

/** A file of Knowledge that counts in the project. */
export interface KnowledgeFileToRead {
  id: string
  title: string
  chars: number
  /** Of the project, not of the organisation. */
  isOwn: boolean
  /** The source that it is copied from; null: a person added it. */
  source: { id: string; name: string; isTracker: boolean } | null
  pages: number | null
  seconds: number | null
  /** From when on it holds, as far as somebody or its text says it. */
  date: string | null
}

export interface KnowledgeToRead {
  documents: DocumentToRead[]
  /** Every file that everybody may open, those without text included. */
  files: KnowledgeFileToRead[]
  /** How many more the person who started the run could open, and the tree does not know: they are for some people, or not for this model. */
  closed: number
  /** Files that everybody may open beyond those of `files`: there are more than are looked at. */
  more?: number
  /** WHL-6: those of `files` that the person who started the run left out. */
  leftOut?: ReadonlySet<string>
  /** Files that count and have no text to read now, as long as nobody decided about the personal data in them, or while it is still being read. */
  notReady?: readonly NotReadyFile[]
}

export interface NotReadyFile {
  id: string
  title: string
  why: 'held' | 'in_work' | 'failed'
  /** How many wait for the same reason, when not all of them are here. */
  all?: number
}

/** `knowledge_files` rows (`f`) that no list and no source keeps from anybody who reads the files of their place. */
const isOpenToAll = (tx: OrgTx) => tx.fragment`f.access_state = 'open' and ${isOpenTo(tx, NOBODY)}`

/**
 * The files of Knowledge that count in the project, for the person who started the run and for the model of the agents' jobs.
 * `first`: those that have to be among them when there are more than are looked at.
 */
export async function knowledgeToRead(tx: OrgTx, userId: string, projectId: string, leftOut: ReadonlySet<string> = new Set(), first: ReadonlySet<string> = new Set()): Promise<KnowledgeToRead> {
  const scopes = await knowledgeReadScopes(tx, userId, projectId)
  if (!scopes.org && !scopes.projectId) return { documents: [], files: [], closed: 0 }
  const placed = tx.fragment`f.org_id = ${tx.orgId} and f.withdrawn_at is null and ${inScopes(tx, scopes, projectId)} and ${isOpenTo(tx, userId)}
      and not exists (select 1 from knowledge_files w where w.org_id = f.org_id and w.id = f.superseded_by and w.status = 'ready' and ${countsInstead(tx)})`
  const counting = tx.fragment`f.status = 'ready' and ${placed}`
  const open = await tx.readForModel(await modelOfJobs(tx), () => tx.readFilesAs({ userId }, () => tx.named('specs.recovery.knowledge')<KnowledgeFileToRead & { all: number }>`
    with looked_at as materialized (
      select f.id, f.org_id, f.name, f.project_id, f.source_id, f.valid_from, (count(*) over ())::int as "all" from knowledge_files f where ${counting} and ${isOpenToAll(tx)}
      order by f.id = any(${uuidArray([...first])}::uuid[]) desc, f.id = any(${uuidArray([...leftOut])}::uuid[]), f.project_id is null, ${nameOrder(tx, tx.fragment`f.name`)}, f.id limit ${FILES}
    )
    select f.id, f.name as title, f.project_id is not null as "isOwn", coalesce(c.chars, 0)::int as chars, c.pages, r.seconds, f.valid_from::text as date, f."all",
      case when s.id is not null and ${standsApart(tx)} then jsonb_build_object('id', s.id, 'name', s.name, 'isTracker', s.kind = any(${`{${TRACKER_CONNECTION_KINDS.join(',')}}`}::text[])) end as source
    from looked_at f
      left join knowledge_sources s on s.org_id = f.org_id and s.id = f.source_id
      left join lateral (select sum(length(c.text)) as chars, max(c.page) as pages from knowledge_chunks c
        where c.org_id = f.org_id and c.file_id = f.id and c.version = (select max(x.version) from knowledge_chunks x where x.org_id = f.org_id and x.file_id = f.id)) c on true
      left join lateral (select r.seconds from knowledge_recordings r where r.org_id = f.org_id and r.file_id = f.id order by r.version desc limit 1) r on true
    order by f.project_id is null, ${nameOrder(tx, tx.fragment`f.name`)}, f.id`))
  const [all] = await tx.readForModel(null, () => tx.readFilesAs({ userId }, () => tx.named('specs.recovery.knowledge_count')<{ files: number }>`select count(*)::int as files from knowledge_files f where ${counting}`))
  // everybody of the project sees the tree, so it names none that only some may open
  const notReady = await tx.readForModel(await modelOfJobs(tx), () => tx.readFilesAs({ userId }, () => tx.named('specs.recovery.knowledge_not_ready')<Required<NotReadyFile>>`
    select id, title, why, "all" from (
      select w.*, (count(*) over (partition by w.why))::int as "all", row_number() over (partition by w.why order by ${nameOrder(tx, tx.fragment`w.title`)}, w.id) as place from (
        select f.id, f.name as title, case when f.status = 'held' then 'held' when f.status in ('uploading', 'processing') then 'in_work' else 'failed' end as why
        from knowledge_files f where f.status in ('uploading', 'processing', 'held', 'failed', 'refused') and ${placed} and ${isOpenToAll(tx)}
      ) w
    ) w where place <= ${NOT_READY_NAMED} order by ${nameOrder(tx, tx.fragment`title`)}, id`))
  const counted = open[0]?.all ?? 0
  const told = await toldOfFiles(tx, open.map((f) => f.id))
  const files = open.flatMap(({ all: _, ...f }) => (standingOf(told.get(f.id)?.told ?? { kind: 'file' }) === 'set_aside' ? [] : [f]))
  let room = READ_LIMITS.documentChars * ORG_PART
  const documents = files.flatMap((f): DocumentToRead[] => {
    if (f.chars === 0 || leftOut.has(f.id)) return []
    if (!f.isOwn) {
      if (f.chars > room) return []
      room -= f.chars
    }
    return [{ kind: 'knowledge', id: f.id, title: f.title, chars: f.chars }]
  })
  return { documents, files, leftOut, notReady, more: counted - open.length, closed: Math.max(0, all!.files - counted) }
}

/** Whether the project has a document of its own that a run would read: what the whole organisation wrote says nothing of this product. */
export async function hasOwnDocuments(tx: OrgTx, userId: string, projectId: string): Promise<boolean> {
  const scopes = await knowledgeReadScopes(tx, userId, projectId)
  if (!scopes.projectId) return false
  const rows = await tx.readFilesAs({ userId }, () => tx.named('specs.recovery.own_documents')<{ one: number }>`
    select 1 as one from knowledge_files f where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.status = 'ready' and f.withdrawn_at is null and ${inScopes(tx, scopes, projectId)} and ${isOpenTo(tx, userId)} and ${isOpenToAll(tx)} limit 1`)
  return rows.length > 0
}

/** Files of Knowledge that the tree names one by one. */
const NAMED = 60

type KnowledgeSaid = Pick<KnowledgeToRead, 'files' | 'closed' | 'more' | 'leftOut' | 'notReady'>

/** What the tree says of the files of Knowledge: each one that a person added, and each source that others are copied from. `read`: those that somebody read. */
export const knowledgeRead = (knowledge: KnowledgeSaid, read: ReadonlySet<string>): RecoveryTreeRead[] => knowledgeRows(knowledge, read, NAMED).map(({ leave: _, ...row }) => row)

/** WHL-6: the same before a run is there, with how a person says that something is not read. `named`: files that stand there one by one. */
export function knowledgeRows({ files, closed, more = 0, leftOut = new Set(), notReady = [] }: KnowledgeSaid, read: ReadonlySet<string>, named: number): RecoveryStartRead[] {
  const whyNot = (of: readonly KnowledgeFileToRead[]): RecoveryTreeRead['why'] => {
    const left = of.filter((f) => !read.has(f.id))
    return left.length === 0 ? null : left.every((f) => leftOut.has(f.id)) ? 'left_out' : left.every((f) => f.chars === 0) ? 'no_text' : 'too_many'
  }
  const together = (kind: 'knowledge' | 'documents' | 'tickets', name: string, of: readonly KnowledgeFileToRead[], source: string | null): RecoveryStartRead => ({
    kind, id: null, name: name.slice(0, 300), files: of.length, read: of.filter((f) => read.has(f.id)).length, why: whyNot(of), leave: source === null ? null : { kind: 'source', id: source },
  })
  const single = files.filter((f) => f.source === null)
  const copied = Map.groupBy(files.filter((f) => f.source !== null), (f) => f.source!.id)
  return [
    ...single.slice(0, named).map((f): RecoveryStartRead => ({
      kind: 'knowledge',
      id: f.id,
      name: f.title.slice(0, 300),
      files: 1,
      read: read.has(f.id) ? 1 : 0,
      why: whyNot([f]),
      ...(f.seconds ? { amount: { unit: 'minutes' as const, count: Math.max(1, Math.round(f.seconds / 60)) } } : f.pages ? { amount: { unit: 'pages' as const, count: f.pages } } : {}),
      ...(f.date ? { date: f.date } : {}),
      leave: f.chars === 0 ? null : { kind: 'file', id: f.id },
    })),
    ...(more > 0 ? [{ kind: 'knowledge' as const, id: null, name: 'Knowledge', files: more, read: 0, why: 'too_many' as const, leave: null }] : []),
    ...(single.length > named ? [together('knowledge', 'Knowledge', single.slice(named), null)] : []),
    ...[...copied].map(([source, of]) => together(of[0]!.source!.isTracker ? 'tickets' : 'documents', of[0]!.source!.name, of, source)),
    ...[...Map.groupBy(notReady, (f) => f.why)].flatMap(([why, of]): RecoveryStartRead[] =>
      (of[0]!.all ?? of.length) > NOT_READY_NAMED
        ? [{ kind: 'knowledge', id: null, name: 'Knowledge', files: of[0]!.all ?? of.length, read: 0, why, leave: null }]
        : of.map((f) => ({ kind: 'knowledge', id: f.id, name: f.title.slice(0, 300), files: 1, read: 0, why, leave: null }))),
    ...(closed > 0 ? [{ kind: 'knowledge' as const, id: null, name: 'Knowledge', files: closed, read: 0, why: 'no_access' as const, leave: null }] : []),
  ]
}

/** What these files of Knowledge are, as a feature of the tree names its sources. One that is gone, or that not everybody may open any more, is not there. */
export async function openSources(tx: OrgTx, fileIds: readonly string[]): Promise<Map<string, { kind: RecoverySourceKind; title: string }>> {
  if (fileIds.length === 0) return new Map()
  const rows = await tx.named('specs.recovery.source_kinds')<{ id: string; title: string; kind: string | null; isRecording: boolean }>`
    select f.id, f.name as title, s.kind, exists (select 1 from knowledge_recordings r where r.org_id = f.org_id and r.file_id = f.id) as "isRecording"
    from knowledge_files f left join knowledge_sources s on s.org_id = f.org_id and s.id = f.source_id
    where f.org_id = ${tx.orgId} and f.id = any(${uuidArray(fileIds)}::uuid[]) and f.status <> 'deleted' and ${isOpenToAll(tx)}`
  const has = (kinds: readonly string[], kind: string | null): boolean => kind !== null && kinds.includes(kind)
  return new Map(rows.map((r) => [r.id, { title: r.title, kind: r.isRecording || has(MEETING_CONNECTION_KINDS, r.kind) ? 'recording' : has(TRACKER_CONNECTION_KINDS, r.kind) ? 'tickets' : has(CHAT_CONNECTION_KINDS, r.kind) ? 'message' : 'document' }]))
}

const GUIDE = /\.(?:md|mdx|markdown|rst|adoc|txt)$/i
/** They are about the work on the code, or about rights to it, not about what people do with the product. */
const NO_GUIDE = /(?:^|\/)(?:changelog|changes|history|licen[cs]e|notice|contributing|code[_-]of[_-]conduct|security|authors|maintainers|codeowners|requirements|robots|humans|third[_-]party[^/]*|agents|claude|copilot-instructions)(?:[._-][^/]*)?\.[a-z]+$/i
const GUIDES = 60
const GUIDE_BYTES = 400_000

/** The guides of a repository: what stands at its top and in its folders of documents. `isOut`: what a person or the project keeps out. */
export function guidesOf(repositoryId: string, files: ReadonlyMap<string, Pick<TreeFile, 'size' | 'type' | 'link'>>, isOut: (path: string) => boolean): DocumentToRead[] {
  const out: Array<DocumentToRead & { rank: number }> = []
  for (const [path, file] of files) {
    if (file.type !== 'blob' || file.link || !GUIDE.test(path) || NO_GUIDE.test(path) || isOut(path)) continue
    const depth = path.split('/').length - 1
    const isReadme = /(?:^|\/)readme[^/]*$/i.test(path)
    const inDocs = /(?:^|\/)(?:docs?|documentation|handbook|manual|guides?|help)\//i.test(path)
    if ((!isReadme && !inDocs && depth > 0) || (isReadme && depth > 2) || (file.size ?? 0) > GUIDE_BYTES || file.size === 0) continue
    out.push({ kind: 'repository', id: repositoryId, title: path, chars: file.size ?? 4_000, rank: depth === 0 ? 0 : inDocs ? 1 : 2 })
  }
  return out.sort((a, b) => a.rank - b.rank || (a.title < b.title ? -1 : 1)).slice(0, GUIDES).map(({ rank: _, ...d }) => d)
}
