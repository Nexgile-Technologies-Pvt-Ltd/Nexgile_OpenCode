/**
 * REG-2: the near-copies of knowledge files as people see them, and which of them counts.
 *
 * - A list is of one place: a project's files with the organisation's own that are like one of them, or the
 *   organisation's own. It is made of files its reader may read: a pair with another one connects nothing, and no number
 *   says that there is one.
 * - `knowledge_files.superseded_by` names the file that counts instead. A project's file replaces files of its project only
 *   (elsewhere nobody would find what counts), one of the organisation's any. A mark holds while the file it names can be
 *   found by the search (`replacesIt` in needs.ts, and the functions of migration 0209): when that is deleted, refused or moved away,
 *   the copy counts again.
 * - Undo gives each file what stood there before the last choice (`superseded_before`). Choices made before that one are
 *   taken back by the next undo, without what they had replaced.
 * - Audit rows carry the decision and how many files it is about, never a name.
 */
import type { OrgTx } from '@nexgile/db'
import { KNOWLEDGE_COMPARE_MAX_CHARS, KNOWLEDGE_COPY_FILES_MAX, KNOWLEDGE_COPY_GROUPS_MAX, type KnowledgeComparison, type KnowledgeCopies, type KnowledgeCopiesBody, type KnowledgeCopy, type KnowledgeFileContentType, type KnowledgeFileRef } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { tellKnowledgeChanged } from '../../specs/activity.ts'
import { compareMarkdown } from '../../specs/versions/compare.ts'
import { knowledgeActionsAt, knowledgeReadScopes, readableKnowledgeFiles } from '../authz.ts'
import { changeAuditActor, lockKnowledge, placeIs, type KnowledgeActor } from '../files.ts'
import { replacesIt } from '../needs.ts'
import { filesInProject, inScopes, type KnowledgeReadScopes } from '../shared/rule.ts'
import { knowledgeFileText } from '../text.ts'
import { agreementOf, FINGERPRINT_VERSION } from './fingerprint.ts'
import { groupsOf, isNearCopy, type SimilarPair } from './groups.ts'
import { copiesOn } from './switch.ts'
import { sourcesDue } from '../version-texts.ts'
import { compareNames } from '../../text-search/name-order.ts'

/** The closest pairs of a place that its groups are made of. */
export const PAIRS_READ = 5_000

/** Files the search finds (as migration 0160 has them), which alone are shown, and replace others. */
const FOUND_STATUSES: readonly string[] = ['ready', 'uploading', 'processing', 'held']
const FOUND = textArray(FOUND_STATUSES)

/** Of these files, those another one counts instead of, with that one. */
export async function replacementsOf(tx: OrgTx, fileIds: readonly string[]): Promise<Map<string, KnowledgeFileRef>> {
  if (fileIds.length === 0) return new Map()
  const rows = await tx.named('knowledge.copies.replacements')<{ fileId: string; id: string; name: string }>`
    select f.id as "fileId", w.id, w.name from knowledge_files f
    join knowledge_files w on ${replacesIt(tx)}
    where f.org_id = ${tx.orgId} and f.id = any(${textArray([...new Set(fileIds)])}::uuid[])`
  return new Map(rows.map(({ fileId, id, name }) => [fileId, { id, name }]))
}

/** Whether another file counts instead of one of those a search in these places finds. */
export async function hasReplaced(tx: OrgTx, scopes: KnowledgeReadScopes): Promise<boolean> {
  if (!copiesOn(tx.orgId)) return false
  const rows = await tx.named('knowledge.copies.any_replaced')`
    select 1 from knowledge_files f where f.org_id = ${tx.orgId} and f.superseded_by is not null and ${inScopes(tx, scopes)} limit 1`
  return rows.length > 0
}

type Pair = SimilarPair & { foundAt: Date }

/** The pairs with a file of the place whose two files the reader may read, the closest first. */
async function pairsAt(tx: OrgTx, projectId: string | null, scopes: KnowledgeReadScopes): Promise<Pair[]> {
  const rows = await tx.named('knowledge.copies.pairs')<{ aId: string; aName: string; bId: string; bName: string; agreement: number; foundAt: Date }>`
    with here as materialized (
      select id from knowledge_files where org_id = ${tx.orgId} and ${placeIs(tx, projectId)} and status = any(${FOUND}::text[])
    ),
    pairs as (
      select * from knowledge_similar_files where org_id = ${tx.orgId} and kept_at is null and file_id in (select id from here)
      union
      select * from knowledge_similar_files where org_id = ${tx.orgId} and kept_at is null and other_id in (select id from here)
    )
    select a.id as "aId", a.name as "aName", b.id as "bId", b.name as "bName", p.agreement, p.found_at as "foundAt"
    from pairs p
      join knowledge_files a on a.id = p.file_id and a.org_id = p.org_id and a.status = any(${FOUND}::text[])
      join knowledge_files b on b.id = p.other_id and b.org_id = p.org_id and b.status = any(${FOUND}::text[])
    where (select count(*) from knowledge_files f where f.org_id = p.org_id and f.id in (a.id, b.id) and ${inScopes(tx, scopes)}) = 2
    order by p.agreement desc, a.id, b.id limit ${PAIRS_READ}`
  return rows.map((r) => ({ a: { id: r.aId, name: r.aName }, b: { id: r.bId, name: r.bName }, agreement: r.agreement, foundAt: r.foundAt }))
}

interface Member {
  id: string
  projectId: string | null
  name: string
  contentType: KnowledgeFileContentType
  sizeBytes: number
  changedAt: Date
  replacedAt: Date | null
  replacedBy: KnowledgeFileRef | null
}

async function membersOf(tx: OrgTx, fileIds: readonly string[]): Promise<Map<string, Member>> {
  const rows = await tx.named('knowledge.copies.members')<Omit<Member, 'replacedBy'>>`
    select f.id, f.project_id as "projectId", f.name, v.content_type as "contentType", v.size_bytes::float8 as "sizeBytes",
      coalesce(v.source_modified_at, v.uploaded_at) as "changedAt", f.superseded_at as "replacedAt"
    from knowledge_files f join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = f.current_version
    where f.org_id = ${tx.orgId} and f.id = any(${textArray(fileIds)}::uuid[])`
  const replacements = await replacementsOf(tx, fileIds)
  return new Map(rows.map((r) => [r.id, { ...r, sizeBytes: Number(r.sizeBytes), replacedBy: replacements.get(r.id) ?? null }]))
}

const newestFirst = (a: Member, b: Member) => b.changedAt.getTime() - a.changedAt.getTime() || compareNames(a.name, b.name) || a.id.localeCompare(b.id)

/** The members in the order they are shown, and when a person said that the first one counts (null: nobody did). */
export function orderMembers(members: readonly Member[]): { files: Member[]; counting: number; decidedAt: Date | null } {
  const ids = new Set(members.map((m) => m.id))
  const chosen = new Map<string, Date>()
  for (const m of members) {
    if (!m.replacedBy || !ids.has(m.replacedBy.id)) continue
    const at = m.replacedAt ?? new Date(0)
    if (!(chosen.get(m.replacedBy.id)! >= at)) chosen.set(m.replacedBy.id, at)
  }
  const at = (m: Member) => chosen.get(m.id)?.getTime() ?? Number.NEGATIVE_INFINITY
  const counting = members.filter((m) => !m.replacedBy).sort((a, b) => (at(a) === at(b) ? newestFirst(a, b) : at(b) - at(a)))
  const [first, ...others] = counting
  const files = [...(first ? [first] : []), ...others.sort(newestFirst), ...members.filter((m) => m.replacedBy).sort(newestFirst)]
  return { files, counting: counting.length, decidedAt: (first && chosen.get(first.id)) ?? null }
}

/** How far each file agrees with the one beside it in `firsts`, by the first one's id and the file's. */
async function agreements(tx: OrgTx, pairs: ReadonlyArray<{ first: string; file: string }>): Promise<Map<string, number>> {
  if (pairs.length === 0) return new Map()
  const rows = await tx.named('knowledge.copies.agreements')<{ first: string; file: string; agreement: number }>`
    select x.first, x.file, (100 * (select count(*) from unnest(a.hashes, b.hashes) as h (one, other) where h.one = h.other) / cardinality(a.hashes))::int as agreement
    from unnest(${textArray(pairs.map((p) => p.first))}::uuid[], ${textArray(pairs.map((p) => p.file))}::uuid[]) as x (first, file)
    join knowledge_fingerprints a on a.file_id = x.first and a.org_id = ${tx.orgId}
    join knowledge_fingerprints b on b.file_id = x.file and b.org_id = ${tx.orgId}`
  return new Map(rows.map((r) => [`${r.first} ${r.file}`, r.agreement]))
}

/** The groups of the place (`projectId`; null: the organisation's own files) that `userId` sees. */
export async function listCopies(tx: OrgTx, userId: string, projectId: string | null): Promise<KnowledgeCopies> {
  const scopes = await knowledgeReadScopes(tx, userId, projectId)
  // before the pairs: a file whose comparison ends between the two reads is then missing AND waiting, and the page asks
  // again. The other way round it is missing and nothing waits, and the page keeps a group without it
  const [waiting] = await tx.named('knowledge.copies.waiting')<{ n: number }>`
    select count(*)::int as n from knowledge_files where org_id = ${tx.orgId} and ${placeIs(tx, projectId)} and status = 'ready' and compared_version < ${FINGERPRINT_VERSION}`
  const pairs = (await pairsAt(tx, projectId, scopes)).filter(isNearCopy)
  const groups = groupsOf(pairs)
  const members = await membersOf(tx, groups.flat())
  const shown = groups.map((ids) => ({ ...orderMembers(ids.flatMap((id) => members.get(id) ?? [])), total: ids.length })).sort((a, b) => Number(b.counting > 1) - Number(a.counting > 1) || b.total - a.total)
  const page = shown.slice(0, KNOWLEDGE_COPY_GROUPS_MAX).map((g) => ({ ...g, files: g.files.slice(0, KNOWLEDGE_COPY_FILES_MAX) }))

  const alike = await agreements(tx, page.flatMap(({ files: [first, ...others] }) => others.map((f) => ({ first: first!.id, file: f.id }))))
  const foundAt = new Map<string, Date>()
  for (const p of pairs) for (const { id } of [p.a, p.b]) if (!(foundAt.get(id)! <= p.foundAt)) foundAt.set(id, p.foundAt)
  const manages = managesAt(tx, userId)
  const own = projectId !== null && (await manages(projectId))
  const orgs = await manages(null)

  return {
    groups: page.map(({ files, total, decidedAt }) => ({
      total,
      files: files.map(
        ({ replacedAt: _, ...f }, i): KnowledgeCopy => ({
          ...f,
          changedAt: f.changedAt.toISOString(),
          agreement: i === 0 ? null : (alike.get(`${files[0]!.id} ${f.id}`) ?? null),
          joined: i > 0 && !f.replacedBy && decidedAt !== null && foundAt.get(f.id)! > decidedAt,
          canReplace: f.projectId === null ? orgs : own,
        }),
      ),
    })),
    total: shown.length,
    open: shown.filter((g) => g.counting > 1).length,
    waiting: waiting?.n ?? 0,
  }
}

/** Where the texts of two files differ that the person may read, as they are searched (404 otherwise). */
export async function compareCopies(tx: OrgTx, userId: string, fileId: string, otherId: string): Promise<KnowledgeComparison> {
  if (!(await readableKnowledgeFiles(tx, userId, [otherId], { whenUnchecked: 'refuse' })).has(otherId)) throw new ApiError('not_found')
  const read = async (id: string) => {
    const file = await knowledgeFileText(tx, id)
    if (!file) throw new ApiError('not_found')
    return { file: { id, name: file.name, version: file.version, cut: file.markdown.length > KNOWLEDGE_COMPARE_MAX_CHARS }, text: file.markdown.slice(0, KNOWLEDGE_COMPARE_MAX_CHARS) }
  }
  const [from, to] = [await read(fileId), await read(otherId)]
  const prints = await tx.named('knowledge.copies.fingerprints')<{ hashes: number[] }>`
    select hashes from knowledge_fingerprints where org_id = ${tx.orgId} and file_id in (${fileId}, ${otherId})`
  const agreement = prints.length === 2 ? agreementOf(prints[0]!.hashes, prints[1]!.hashes) : null
  const { hunks, stats } = compareMarkdown(from.text, to.text, 'steering')
  return { from: from.file, to: to.file, agreement, hunks, stats }
}

interface LockedFile {
  id: string
  projectId: string | null
  status: string
  supersededBy: string | null
}

/** The live files of these ids, locked, by id; 404 when one is missing or its place is not the person's to read. */
async function lockFiles(tx: OrgTx, userId: string, ids: readonly string[]): Promise<Map<string, LockedFile>> {
  const readable = await readableKnowledgeFiles(tx, userId, ids, { whenUnchecked: 'refuse' })
  if (ids.some((id) => !readable.has(id))) throw new ApiError('not_found')
  const rows = await tx.named('knowledge.copies.lock')<LockedFile>`
    select id, project_id as "projectId", status, superseded_by as "supersededBy" from knowledge_files
    where org_id = ${tx.orgId} and id = any(${textArray(ids)}::uuid[]) and status <> 'deleted' order by id for no key update`
  if (rows.length < new Set(ids).size) throw new ApiError('not_found')
  return new Map(rows.map((r) => [r.id, r]))
}

/** Whether the person may change files of a place, asked once for each. */
function managesAt(tx: OrgTx, userId: string): (projectId: string | null) => Promise<boolean> {
  const known = new Map<string | null, boolean>()
  return async (projectId) => {
    if (!known.has(projectId)) known.set(projectId, Boolean((await knowledgeActionsAt(tx, userId, projectId))?.has('knowledge.manage')))
    return known.get(projectId)!
  }
}

/** 403 unless the person may change each of these files. */
async function requireManage(tx: OrgTx, userId: string, files: Iterable<LockedFile>): Promise<void> {
  const manages = managesAt(tx, userId)
  for (const file of files) if (!(await manages(file.projectId))) throw new ApiError('forbidden')
}

/** `only_this`: the file counts, and the others are replaced by it. */
async function chooseFile(tx: OrgTx, userId: string, fileId: string, others: readonly string[]): Promise<number> {
  const files = await lockFiles(tx, userId, [fileId, ...others])
  const chosen = files.get(fileId)!
  if (!FOUND_STATUSES.includes(chosen.status)) throw new ApiError('conflict', 'This file has no text that can be found: it cannot count instead of another.', { details: { reason: 'not_found_by_search' } })
  const replaced = others.map((id) => files.get(id)!)
  await requireManage(tx, userId, chosen.supersededBy === null ? replaced : [chosen, ...replaced])
  if (chosen.projectId !== null && replaced.some((f) => f.projectId !== chosen.projectId)) {
    throw new ApiError('conflict', "A project's file cannot replace one from another place.", { details: { reason: 'other_place' } })
  }
  // SRC-8: nor can a file that is not for that project
  for (const projectId of new Set(replaced.flatMap((f) => f.projectId ?? []))) {
    if (!(await filesInProject(tx, projectId, [fileId])).has(fileId)) throw new ApiError('conflict', 'A file cannot count instead of one of a project it is not shared with.', { details: { reason: 'other_place' } })
  }
  const changed = await tx.named('knowledge.copies.choose')<{ id: string }>`
    update knowledge_files set superseded_before = superseded_by, superseded_at = now(), superseded_by = case when id = ${fileId} then null else ${fileId}::uuid end
    where org_id = ${tx.orgId} and (
      (id = ${fileId} and superseded_by is not null) or (id = any(${textArray(others)}::uuid[]) and superseded_by is distinct from ${fileId}::uuid))
    returning id`
  await sourcesDue(tx, changed.map((f) => f.id))
  return changed.length
}

/** `undo`: each file the last choice of this one changed is what it was before. */
async function undoChoice(tx: OrgTx, userId: string, fileId: string): Promise<number> {
  const affected = await tx.named('knowledge.copies.last_choice')<{ id: string }>`
    with replaced as (select id, superseded_at from knowledge_files where org_id = ${tx.orgId} and superseded_by = ${fileId} and status <> 'deleted'),
    last as (select max(superseded_at) as at from replaced)
    select r.id from replaced r, last where r.superseded_at is not distinct from last.at
    union all
    select f.id from knowledge_files f, last where f.org_id = ${tx.orgId} and f.id = ${fileId} and f.superseded_by is null and f.superseded_at = last.at`
  if (!affected.some((f) => f.id !== fileId)) throw new ApiError('conflict', 'No file is replaced by this one any more.', { details: { reason: 'nothing_to_undo' } })
  const files = await lockFiles(tx, userId, affected.map((f) => f.id))
  await requireManage(tx, userId, files.values())
  await tx.named('knowledge.copies.undo')`
    update knowledge_files f set superseded_at = null, superseded_before = null,
      superseded_by = (select b.id from knowledge_files b where b.id = f.superseded_before and b.org_id = f.org_id and b.status <> 'deleted')
    where f.org_id = ${tx.orgId} and f.id = any(${textArray([...files.keys()])}::uuid[])`
  // what was right one after the other may be a circle when only a part of it is taken back: then each of these counts
  await tx.named('knowledge.copies.undo_circles')`
    with recursive chain as (
      select id as start, superseded_by as at, 1 as steps from knowledge_files where org_id = ${tx.orgId} and id = any(${textArray([...files.keys()])}::uuid[]) and superseded_by is not null
      union all
      select c.start, f.superseded_by, c.steps + 1 from chain c join knowledge_files f on f.id = c.at and f.org_id = ${tx.orgId}
      where f.superseded_by is not null and c.at <> c.start and c.steps < 100
    )
    update knowledge_files set superseded_by = null where org_id = ${tx.orgId} and id in (select start from chain where at = start)`
  await sourcesDue(tx, [...files.keys()])
  return files.size
}

/** `counts`: the file counts, although another one was to replace it. */
async function countAgain(tx: OrgTx, userId: string, fileId: string): Promise<number> {
  const files = await lockFiles(tx, userId, [fileId])
  await requireManage(tx, userId, files.values())
  if (files.get(fileId)!.supersededBy === null) return 0
  await tx.named('knowledge.copies.counts')`
    update knowledge_files set superseded_by = null, superseded_at = null, superseded_before = null where id = ${fileId} and org_id = ${tx.orgId}`
  await sourcesDue(tx, [fileId])
  return 1
}

/**
 * `this_too` and `all`: the pairs of the file with the others, or of all of them, are not shown any more. `ask_again`
 * takes the last of these decisions back. Pairs of which the person may change neither file stay as they are.
 */
async function keepPairs(tx: OrgTx, userId: string, fileId: string, others: readonly string[], decision: 'this_too' | 'all' | 'ask_again'): Promise<number> {
  const files = await lockFiles(tx, userId, [fileId, ...others])
  const manages = managesAt(tx, userId)
  const mine: string[] = []
  for (const f of files.values()) if (await manages(f.projectId)) mine.push(f.id)
  if (mine.length === 0) throw new ApiError('forbidden')
  const all = textArray([...files.keys()])
  const pairs = await tx.named('knowledge.copies.keep')`
    with pairs as (
      select file_id, other_id, kept_at from knowledge_similar_files
      where org_id = ${tx.orgId} and file_id = any(${all}::uuid[]) and other_id = any(${all}::uuid[])
        and (${decision !== 'this_too'} or ${fileId}::uuid in (file_id, other_id))
        and (file_id = any(${textArray(mine)}::uuid[]) or other_id = any(${textArray(mine)}::uuid[]))
    )
    update knowledge_similar_files s set kept_at = case when ${decision !== 'ask_again'} then now() end
    from pairs p
    where s.org_id = ${tx.orgId} and s.file_id = p.file_id and s.other_id = p.other_id
      and case when ${decision !== 'ask_again'} then p.kept_at is null else p.kept_at = (select max(kept_at) from pairs) end
    returning 1`
  return pairs.length === 0 ? 0 : files.size
}

/** What a person says of a file and the others of its group (`specs.knowledge.copies.decide`). */
export async function decideCopies(tx: OrgTx, audit: AuditSink, actor: KnowledgeActor, fileId: string, body: KnowledgeCopiesBody): Promise<void> {
  const others = 'others' in body ? [...new Set(body.others)] : []
  if (others.includes(fileId)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.others', message: 'must not name the file itself' }] })
  // a move of one of the files waits, as filing does
  await lockKnowledge(tx)
  const { userId, meta } = actor
  const changed = await (() => {
    switch (body.decision) {
      case 'only_this':
        return chooseFile(tx, userId, fileId, others)
      case 'undo':
        return undoChoice(tx, userId, fileId)
      case 'counts':
        return countAgain(tx, userId, fileId)
      default:
        return keepPairs(tx, userId, fileId, others, body.decision)
    }
  })()
  if (changed === 0) return
  const [file] = await tx.named('knowledge.copies.project')<{ projectId: string | null }>`select project_id as "projectId" from knowledge_files where id = ${fileId} and org_id = ${tx.orgId}`
  await audit.record(
    {
      action: 'specs.knowledge.copies_decided',
      orgId: tx.orgId,
      actor: changeAuditActor(actor),
      target: { type: 'knowledge_file', id: fileId },
      outcome: 'success',
      details: { project_id: file!.projectId, decision: body.decision, files: changed },
      requestId: meta?.requestId ?? null,
      ip: meta?.ip ?? null,
      userAgent: meta?.userAgent ?? null,
    },
    tx,
  )
  await tellKnowledgeChanged(tx, file!.projectId)
}
