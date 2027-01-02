/**
 * TRC-9: which knowledge files a text must not quietly rest on. A file is one of them for a group of people
 *
 * - when not everybody of the group may read it: its source lets only some in (SRC-6), it is on a list for named people (SCP-2), or
 *   its source is not shared with the project (SRC-8);
 * - or when it has a confidentiality label that people are asked about (`knowledge_labels.asks`).
 *
 * The database says it (`restricted_files`, migration restricted_sources), whoever asks: what is answered here are numbers and the
 * strictest label, never a file's name. Whom a text can reach does not depend on whom the person who asks sees either: a guest of a
 * project sees few people (SGN-10), so who they all are is read for nobody.
 */
import { forNobody, type OrgTx } from '@nexgile/db'
import type { RestrictedSources } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { findLiveKnowledgePlace, findLiveProject, projectPeople } from '../authz.ts'
import { nameOrder } from '../../text-search/name-order.ts'

const IDS = /(?<![0-9a-f-])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-f-])/gi
/** Ids that are read from one call, and files that are noted of one answer. */
export const NAMED_MAX = 1000

/** Every id in a call's arguments, or in a card, also inside its texts (a source is written as a link): those that are knowledge files count as what it rests on. */
export function fileIdsIn(value: unknown, out: Set<string> = new Set(), depth = 0): Set<string> {
  if (typeof value === 'string') {
    for (const [id] of value.matchAll(IDS)) if (out.size < NAMED_MAX) out.add(id.toLowerCase())
  } else if (value && typeof value === 'object' && depth < 8) {
    for (const inner of Object.values(value)) if (out.size < NAMED_MAX) fileIdsIn(inner, out, depth + 1)
  }
  return out
}

export interface RestrictedFile {
  id: string
  /** The strictest label that people are asked about; null: none. */
  labelId: string | null
  /** Who of the group may read it; null: everybody. */
  readers: string[] | null
}

/** Of these files, those that are restricted for these people. */
export async function restrictedAmong(tx: OrgTx, projectId: string | null, people: readonly string[], fileIds: readonly string[]): Promise<RestrictedFile[]> {
  const ids = [...new Set(fileIds)]
  if (ids.length === 0) return []
  return tx.named('specs.restricted.files')<RestrictedFile>`
    select file_id as id, label_id as "labelId", readers from restricted_files(${textArray(ids)}::uuid[], ${projectId}::uuid, ${textArray([...people])}::uuid[]) order by file_id`
}

/**
 * Everybody with a role on the project, and for a private area (KNW-3) on the one it belongs to: a page there is a draft, and what it
 * rests on is noted for the people who get it once it is published. For what belongs to no project of people (the organisation's own
 * notes) all its members.
 */
export async function peopleOf(tx: OrgTx, projectId: string): Promise<string[]> {
  const place = await findLiveKnowledgePlace(tx, projectId)
  const project = place?.area ? await findLiveProject(tx, place.area.projectId) : place
  return project ? [...(await forNobody(tx, () => projectPeople(tx, project))).keys()] : peopleOfOrg(tx)
}

/** Everybody of the organisation: who a text can reach once it left its project. */
export async function peopleOfOrg(tx: OrgTx): Promise<string[]> {
  return (await forNobody(tx, () => tx.named('specs.restricted.members')<{ id: string }>`select user_id as id from memberships where org_id = ${tx.orgId}`)).map((r) => r.id)
}

interface Label {
  id: string
  name: string
}
/** These labels, the strictest first, by the organisation's order. */
export async function strictestFirst(tx: OrgTx, labelIds: readonly (string | null)[]): Promise<Label[]> {
  const ids = [...new Set(labelIds)].filter((id): id is string => id !== null)
  if (ids.length === 0) return []
  return tx.named('specs.restricted.strictest')<Label>`
    select l.id, l.name from knowledge_labels l where l.org_id = ${tx.orgId} and l.id = any(${textArray(ids)}::uuid[]) order by l.position nulls first, ${nameOrder(tx, tx.fragment`l.name`)}, l.id`
}
/** The strictest of these labels, and its name; null without any. */
export const strictestLabel = async (tx: OrgTx, labelIds: readonly (string | null)[]): Promise<Label | null> => (await strictestFirst(tx, labelIds))[0] ?? null

/** What a person is told about these files. `order`: their labels and maybe others, the strictest first; who says it of many asks for it once. */
export async function saidOf(tx: OrgTx, people: readonly string[], files: readonly RestrictedFile[], order?: readonly Label[]): Promise<RestrictedSources> {
  const closed = files.flatMap((f) => (f.readers === null ? [] : [f.readers]))
  const labels = new Set(files.map((f) => f.labelId))
  return {
    files: files.length,
    label: (order ?? (await strictestFirst(tx, [...labels]))).find(({ id }) => labels.has(id))?.name ?? null,
    limited: closed.length > 0,
    readers: closed.length === 0 ? null : people.filter((id) => closed.every((readers) => readers.includes(id))).length,
    people: people.length,
  }
}
