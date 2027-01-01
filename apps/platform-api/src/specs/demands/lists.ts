/**
 * A list of demands and the versions of its source (SCP-1): made from knowledge files, named, deleted, and read again from
 * a newer version of the files or together with a further file, such as the answers to bidders' questions.
 */
import type { OrgTx } from '@nexgile/db'
import { DEMAND_LIMITS, normalizeExternalUrl, type CreateDemandListBody, type NewDemandEditionBody, type ReadDemandSectionsBody, type UpdateDemandListBody } from '@nexgile/platform-client'
import { onlyDayIn } from '@nexgile/spec-model/days'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { getProject, touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { ADDED_POSITION, addFound, compareEdition, markRead, missedOf, POSITIONS_PER_SECTION, recordFound } from './finds.ts'
import { DemandsRefused, sectionReader, sectionsOfFiles, type SourceSection } from './source.ts'
import { findOrgKnowledgeProject } from '../org-knowledge-project.ts'
import { holdLists, settlePeople } from './people.ts'
import { notTheProjects, requireList, requireOwnList, sectionRows, staleList, uuids } from './store.ts'

const listEvent = (actor: SpecsChangeActor, projectId: string, listId: string) => ({ projectId, objectType: 'demand_list', objectId: listId, ...eventActor(actor), meta: actor.meta })

/** Stores the sections of an edition, in their order. */
async function insertSections(tx: OrgTx, listId: string, edition: number, sections: readonly SourceSection[], at: Date): Promise<string[]> {
  const rows = sections.map((s, position) => ({
    id: Bun.randomUUIDv7(),
    position,
    file_id: s.fileId,
    file_version: s.fileVersion,
    heading_path: s.headingPath.slice(-20),
    title: Array.from(s.title).slice(0, 1_000).join(''),
    text_hash: s.hash,
    chars: s.text.length,
    places: s.places.length,
  }))
  await tx.named('specs.demands.insert_sections')`
    insert into demand_sections (id, org_id, list_id, edition, position, file_id, file_version, heading_path, title, text_hash, chars, places, created_at)
    select r.id, ${tx.orgId}, ${listId}, ${edition}, r.position, r.file_id, r.file_version, array(select jsonb_array_elements_text(r.heading_path)), r.title, r.text_hash, r.chars, r.places, ${at}
    from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as r(id uuid, position int, file_id uuid, file_version int, heading_path jsonb, title text, text_hash text, chars int, places int)`
  return rows.map((r) => r.id)
}

const filesOf = (sections: readonly SourceSection[]) => [...new Set(sections.map((s) => s.fileId))]

/** Which files the list is read from: who may open a list for named people alone may open these. */
const setFiles = (tx: OrgTx, listId: string, fileIds: readonly string[]) =>
  tx.named('specs.demands.set_files')`update demand_lists set file_ids = ${uuids(fileIds)}::uuid[] where org_id = ${tx.orgId} and id = ${listId}`

/**
 * SCP-7: the lists of the organisation (in its knowledge project) are regulations that every member reads and projects
 * use; tenders, contracts and lists for named people are a project's.
 */
async function refuseForOrganisation(tx: OrgTx, projectId: string, field: 'kind' | 'people'): Promise<void> {
  if ((await findOrgKnowledgeProject(tx))?.id !== projectId) return
  const message = field === 'kind' ? "The organisation's lists are regulations and policies." : "The organisation's lists are for every member."
  throw new ApiError('validation_failed', message, { details: [{ path: `body.${field}`, code: 'custom', message: 'is for a list of a project' }] })
}

/** The address of the official text as it is stored. */
const sourceUrlOf = (url: string | null | undefined): string | null => (url ? normalizeExternalUrl(url) : null)

/**
 * Makes a list from knowledge files, for everybody or for `body.people` alone, or an empty one of a regulation whose
 * controls are added by hand. Refused before anything is read when they hold more than one list takes.
 */
export async function createList(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: CreateDemandListBody): Promise<string> {
  if (body.kind !== 'regulation') await refuseForOrganisation(tx, projectId, 'kind')
  if (body.people !== null) await refuseForOrganisation(tx, projectId, 'people')
  const sections = await sectionsOfFiles(tx, actor.userId, projectId, body.fileIds)
  await holdLists(tx)
  if (!(await getProject(tx, projectId, { forUpdate: true }))) throw new ApiError('not_found')
  const [count] = await tx.named('specs.demands.list_count')<{ n: number }>`select count(*)::int as n from demand_lists where org_id = ${tx.orgId} and project_id = ${projectId}`
  const max = DEMAND_LIMITS.listsPerProject
  if ((count?.n ?? 0) >= max) {
    const limit = 'demand_lists_per_project'
    ctx.onLimit?.(limit)
    throw new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.`, { details: { limit, max } })
  }
  const id = Bun.randomUUIDv7()
  const at = new Date(ctx.now())
  await tx.named('specs.demands.insert_list')`
    insert into demand_lists (id, org_id, project_id, name, kind, source_url, source_on, edition_started_at, created_by, updated_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${body.name}, ${body.kind}, ${sourceUrlOf(body.sourceUrl)}, ${body.sourceOn ?? null}::date, ${at}, ${actor.userId}, ${actor.userId}, ${at}, ${at})`
  await insertSections(tx, id, 1, sections, at)
  const files = filesOf(sections)
  const isLimited = await settlePeople(tx, ctx, actor, { id, projectId, isLimited: false, isNew: true }, files, body.people, at)
  await setFiles(tx, id, files)
  await recordSpecsEvent(tx, ctx, { ...listEvent(actor, projectId, id), verb: 'specs.demand_list.created', data: { project_id: projectId, kind: body.kind, sections: sections.length, is_limited: isLimited } })
  await touchProject(tx, projectId, at)
  return id
}

export async function updateList(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, body: UpdateDemandListBody): Promise<void> {
  const list = await requireOwnList(tx, projectId, listId)
  const [name, kind] = [body.name ?? list.name, body.kind ?? list.kind]
  const sourceUrl = body.sourceUrl === undefined ? list.sourceUrl : sourceUrlOf(body.sourceUrl)
  const sourceOn = body.sourceOn === undefined ? list.sourceOn : body.sourceOn
  const fields = [
    ...(name === list.name ? [] : ['name' as const]),
    ...(kind === list.kind ? [] : ['kind' as const]),
    ...(sourceUrl === list.sourceUrl && sourceOn === list.sourceOn ? [] : ['source' as const]),
  ]
  if (fields.length === 0) return
  if (body.revision !== list.revision) throw staleList(list.revision)
  if (kind !== 'regulation') await refuseForOrganisation(tx, projectId, 'kind')
  const at = new Date(ctx.now())
  await tx.named('specs.demands.update_list')`
    update demand_lists set name = ${name}, kind = ${kind}, source_url = ${sourceUrl}, source_on = ${sourceOn}::date, revision = revision + 1, updated_by = ${actor.userId}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${listId}`
  await recordSpecsEvent(tx, ctx, { ...listEvent(actor, projectId, listId), verb: 'specs.demand_list.updated', data: { project_id: projectId, fields } })
}

/** Deletes a list with its demands and their answers, for good. */
export async function deleteList(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string): Promise<void> {
  const list = await requireOwnList(tx, projectId, listId)
  const [count] = await tx.named('specs.demands.count_of_list')<{ n: number }>`select count(*)::int as n from demands where org_id = ${tx.orgId} and list_id = ${listId} and status = 'listed'`
  await tx.named('specs.demands.delete_list')`delete from demand_lists where org_id = ${tx.orgId} and id = ${listId}`
  await recordSpecsEvent(tx, ctx, { ...listEvent(actor, projectId, listId), verb: 'specs.demand_list.deleted', data: { project_id: projectId, kind: list.kind, demands: count?.n ?? 0 }, // a list that only some people may open stays unnamed for the others
    ...(list.isLimited ? {} : { objectName: list.name }) })
}

/**
 * Reads the source again: a newer version of its files, or further files beside them. A section with the same text as
 * before keeps its demands and is not read again. Refused while something waits for a decision, and when nothing changed.
 */
export async function newEdition(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, body: NewDemandEditionBody): Promise<void> {
  // files can be long: a list that is not there, or that is the organisation's, is said before they are read
  if ((await requireList(tx, projectId, listId)).isUsed) throw notTheProjects()
  const sections = await sectionsOfFiles(tx, actor.userId, projectId, body.fileIds)
  await holdLists(tx)
  const list = await requireOwnList(tx, projectId, listId)
  if (body.revision !== list.revision) throw staleList(list.revision)
  const [open] = await tx.named('specs.demands.undecided')<{ n: number }>`
    select count(*)::int as n from demands where org_id = ${tx.orgId} and list_id = ${listId} and pending is not null`
  if ((open?.n ?? 0) > 0) throw new DemandsRefused('waiting', { waiting: open!.n })
  const before = await sectionRows(tx, listId, list.edition)
  if (before.length === sections.length && before.every((s, i) => s.hash === sections[i]!.hash)) throw new DemandsRefused('nothing_new')
  const at = new Date(ctx.now())
  const edition = list.edition + 1
  await tx.named('specs.demands.start_edition')`
    update demand_lists set edition = ${edition}, edition_started_at = ${at}, compared_at = null, same_count = 0, revision = revision + 1, updated_by = ${actor.userId}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${listId}`
  const ids = await insertSections(tx, listId, edition, sections, at)
  const files = [...new Set([...list.fileIds, ...filesOf(sections)])]
  await settlePeople(tx, ctx, actor, { ...list, isNew: false }, files, null, at)
  await setFiles(tx, listId, files)
  // a section that somebody read and that has the same text: its demands come along as they are
  const readBefore = new Map<string, string[]>()
  for (const s of before) if (s.readBy !== null) readBefore.set(s.hash, [...(readBefore.get(s.hash) ?? []), s.id])
  const same = sections.flatMap((s, position) => {
    const was = readBefore.get(s.hash)?.shift()
    return was === undefined ? [] : [{ was, now: ids[position]!, position, version: s.fileVersion, file: s.fileId }]
  })
  if (same.length > 0) {
    await tx.named('specs.demands.same_sections')`
      update demand_sections s set read_at = ${at}, read_by = 'same' from jsonb_to_recordset((${{ rows: same }}::jsonb) -> 'rows') as r(now uuid) where s.org_id = ${tx.orgId} and s.id = r.now`
    await tx.named('specs.demands.same_demands')`
      update demands d set edition = ${edition}, section_id = r.now, position = r.position * ${POSITIONS_PER_SECTION}::int + d.position % ${POSITIONS_PER_SECTION}::int, file_id = r.file, file_version = r.version
      from jsonb_to_recordset((${{ rows: same }}::jsonb) -> 'rows') as r(was uuid, now uuid, position int, version int, file uuid)
      where d.org_id = ${tx.orgId} and d.section_id = r.was and d.status in ('found', 'listed', 'declined')`
  }
  // a version nobody finished reading is given up: what was found in its other sections was never decided
  await tx.named('specs.demands.give_up')`delete from demands where org_id = ${tx.orgId} and list_id = ${listId} and status = 'found' and edition < ${edition}`
  // what a person added without a place in the source is not in its text: it stays
  await tx.named('specs.demands.keep_added')`
    update demands set edition = ${edition} where org_id = ${tx.orgId} and list_id = ${listId} and position >= ${ADDED_POSITION} and status = 'listed'`
  await recordSpecsEvent(tx, ctx, { ...listEvent(actor, projectId, listId), verb: 'specs.demand_list.edition_started', data: { project_id: projectId, edition, sections: sections.length, same_sections: same.length } })
  await touchProject(tx, projectId, at)
  await compareEdition(tx, ctx, { ...list, edition, comparedAt: null })
}

/**
 * A person reads sections: `places` takes what looks like a demand and nobody found yet, to be accepted like the agent's;
 * `none` says that the section holds no more. With no sections named, the next ones that nobody read, up to
 * `DEMAND_LIMITS.readSections` in one call.
 */
export async function readSections(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, listId: string, body: ReadDemandSectionsBody): Promise<{ sections: number; found: number; left: number }> {
  const list = await requireOwnList(tx, projectId, listId)
  const rows = await sectionRows(tx, listId, list.edition, body.sectionIds === null ? { unread: true, limit: DEMAND_LIMITS.readSections } : { ids: body.sectionIds })
  if (body.sectionIds !== null && rows.length !== new Set(body.sectionIds).size) throw new ApiError('not_found')
  let found = 0
  if (body.take === 'none') {
    for (const row of rows) await markRead(tx, actor, row.id, 'person', new Date(ctx.now()))
  } else {
    // the files before their sections, as for whoever deletes one: each demand names its file
    await tx.readFilesAs('platform', () => tx.named('specs.demands.hold_files')`select 1 from knowledge_files where org_id = ${tx.orgId} and id = any(${uuids(list.fileIds)}::uuid[]) order by id for key share`)
    const read = sectionReader(tx, actor.userId, projectId)
    for (const row of rows) {
      const source = await read(row)
      const missed = await missedOf(tx, row.id, source)
      const results = await addFound(tx, ctx, actor, list, row, source, missed.map((p) => ({ number: p.number, quote: p.text, kind: p.kind, clause: { deliverable: null, acceptance: null, hasPenalty: null, dueOn: onlyDayIn(p.text) } })), 'person')
      found += results.filter((r) => r.result === 'added').length
      // a place that cannot be taken (longer than a demand may be) still shows as a gap of the section
      await markRead(tx, actor, row.id, 'person', new Date(ctx.now()))
    }
  }
  if (rows.length > 0) await recordFound(tx, ctx, actor, list, rows.length, found)
  await compareEdition(tx, ctx, list)
  const [open] = await tx.named('specs.demands.sections_left')<{ n: number }>`
    select count(*)::int as n from demand_sections where org_id = ${tx.orgId} and list_id = ${listId} and edition = ${list.edition} and read_at is null`
  return { sections: rows.length, found, left: open?.n ?? 0 }
}
