/**
 * A folder goes into the library, as a new skill or as the next version of one (LIB-2). Everything here runs in the transaction of the change: the
 * texts that change are held first, then the names of the library, so that two people at the same moment wait for each other and not in a circle.
 */
import { idFrom } from '@nexgile/agent-spec/edit'
import { isProgram } from '@nexgile/agent-spec/schema'
import { SKILL_TEXT } from '@nexgile/agent-spec/skills'
import { sayCopy } from '@nexgile/agent-spec/skills/ready'
import type { OrgTx } from '@nexgile/db'
import { STUDIO_SKILL_LIMITS as L, STUDIO_TEXT_LIMITS, type StudioSkillRef, type StudioSkillSource } from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import type { StudioEnv } from '../projects/service.ts'
import { type TellEnv, tellKeptWaits } from '../second-person.ts'
import type { Writer } from '../texts/service.ts'
import * as texts from '../texts/store.ts'
import type { UnitId } from '../units/store.ts'
import { LOOK_EVERY_MS } from './from/follow.ts'
import { lookSoon, putFollow } from './from/store.ts'
import type { Incoming } from './incoming.ts'
import * as db from './store.ts'
import { keepWhere, type Where } from './where.ts'

/** What is followed from now on: the place that this folder came from, with the sum of its listing there. */
export interface Came {
  where: Pick<Where, 'place' | 'repositoryId' | 'page'>
  ref: StudioSkillRef
  commit: string
  /** In the repository. */
  folder: string
  sum: string
}
export interface Given {
  source: StudioSkillSource
  /** Null: from a hand or a zip. */
  came: Came | null
}
/** Whoever brings in several with one step says so, and tells of all of them together (`tellKeptWaits`). */
interface Told {
  tellsLater?: boolean
}

export const conflict = (reason: string, message: string, more: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...more } })

export function record<A extends AuditAction>(env: StudioEnv, tx: OrgTx, by: Writer, action: A, textId: string, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target: { type: 'studio_text', id: textId }, outcome: 'success', ...by.meta, details }, tx)
}

/** Over the whole folder, as the library keeps it. */
export const sumOf = ({ name, sha256, files }: Pick<Incoming, 'name' | 'sha256' | 'files'>): string => (files.length === 0 ? sha256 : texts.sumOfFolder(name, [{ path: SKILL_TEXT, sha256 }, ...files]))

const writtenDetails = (version: number, folder: Incoming, { source, came }: Given): AuditDetailsOf<'studio.text.written'> => ({
  version, characters: folder.characters, files: folder.files.length + 1, programs: folder.files.filter(({ path }) => isProgram(path)).length, from: came !== null && came.where.repositoryId === null ? 'address' : source.kind, ...(source.kind === 'ready' && { ready: sayCopy(source) }), waits: true,
})

type There = ReadonlyArray<{ path: string; sha256: string }>
const bytesAdded = ({ files }: Incoming, there: There): number => files.filter((file) => !there.some(({ path, sha256 }) => path === file.path && sha256 === file.sha256)).reduce((sum, { sizeBytes }) => sum + sizeBytes, 0)
/** `there`: the files of the version before, of which nothing is kept twice. Whoever adds files holds the names of the library, so that two of them are not both the last. */
async function requireRoom(tx: OrgTx, folder: Incoming, there: There): Promise<void> {
  const added = bytesAdded(folder, there)
  if (added === 0) return
  if ((await db.storedBytes(tx)) + added > L.storedBytes) {
    throw new ApiError('limit_reached', `The files of all skills of an organisation can have ${L.storedBytes / 1024 ** 3} GB together. Delete a skill that nobody needs.`, { details: { limit: 'studio_skill_bytes', max: L.storedBytes } })
  }
}

export async function ownerFrom(tx: OrgTx, said: { personId: string } | { role: string } | null): Promise<{ id: string | null; role: string | null }> {
  if (said === null) return { id: null, role: null }
  if ('role' in said) return { id: null, role: said.role }
  if (!(await db.isMember(tx, said.personId))) throw new ApiError('validation_failed', 'This person is not in the organisation.', { details: { reason: 'no_member', field: 'owner' } })
  return { id: said.personId, role: null }
}

/** The library has a skill with this name already, which another person may not see. */
export const nameTaken = (name: string, there: db.NamedSkill) => conflict('name_taken', `The library has a skill "${name}" already.`, { name, ...(there.isSeen && { id: there.id, title: there.title, newest: there.newest }) })

/** So many skills are followed from now on where they came from. One row for each repository, however many of them stand in it. */
export async function followThem(env: StudioEnv, tx: OrgTx, skills: ReadonlyArray<{ id: string; came: Came | null }>): Promise<void> {
  const at = env.now()
  const rows = new Map<string, string>()
  for (const { id, came } of skills) {
    if (came === null) continue
    const { where, ref, folder, commit, sum } = came
    if (!rows.has(where.page)) rows.set(where.page, await keepWhere(tx, where, new Date(at), new Date(at + LOOK_EVERY_MS)))
    await putFollow(tx, { textId: id, sourceId: rows.get(where.page)!, ref, folder, commit, sum })
  }
}

export interface NewSkill extends Given, Told {
  title: string
  note: string
  unitId: UnitId
  owner: { id: string | null; role: string | null }
  /** Made again for another name, when that one is taken. */
  named: (name: string) => Promise<Incoming>
  /** Null: one is made from the title. */
  name: string | null
}
/** `taken`: the names of the library, which the caller holds. */
export async function insertNew(env: StudioEnv & TellEnv, tx: OrgTx, by: Writer, taken: Set<string>, { title, note, unitId, owner, named, tellsLater = false, ...given }: NewSkill): Promise<{ id: string; name: string }> {
  if (taken.size >= L.skills) throw new ApiError('limit_reached', `An organisation can have at most ${L.skills} skills. Delete one that nobody needs.`, { details: { limit: 'studio_texts', max: L.skills } })
  const name = given.name ?? idFrom(title, 'skill', taken)
  const folder = await named(name)
  await requireRoom(tx, folder, [])
  const id = Bun.randomUUIDv7()
  await texts.insertText(tx, { id, name, unitId, owner }, { ...folder, title, version: 1, state: 'waits', source: given.source, from: given.came && { sum: given.came.sum, upstream: null }, note, userId: by.userId, at: new Date(env.now()) })
  await record(env, tx, by, 'studio.text.written', id, writtenDetails(1, folder, given))
  taken.add(name)
  if (!tellsLater) await tellKeptWaits(env, tx, by.userId, 'skill', [id])
  return { id, name }
}

export interface NextVersion extends Given, Told {
  title: string
  note: string
  /** The version that was changed. What is not from a repository stands where that one does. */
  from: number
  /** The files of the repository that are different from these, because somebody's own changes stayed. */
  upstream?: ReadonlyArray<{ path: string; content: string | null }> | null
}
/** `held`: the caller holds it, and has seen that its newest version is the one that the person saw. */
export async function insertNext(env: StudioEnv & TellEnv, tx: OrgTx, by: Writer, id: string, held: Pick<texts.HeldText, 'name' | 'newest'>, folder: Incoming, { title, note, from, upstream = null, tellsLater = false, ...given }: NextVersion): Promise<number> {
  if (held.newest >= STUDIO_TEXT_LIMITS.versionNumber) throw new ApiError('limit_reached', 'This skill was changed too often. Make a new one.', { details: { limit: 'studio_text_versions', max: STUDIO_TEXT_LIMITS.versionNumber } })
  if (folder.files.length > 0) await texts.namesInUse(tx)
  await requireRoom(tx, folder, await db.sumsAt(tx, id, held.newest))
  const version = held.newest + 1
  await texts.addVersion(tx, id, held.name, { ...folder, title, version, state: 'waits', source: given.source, from: given.came ? { sum: given.came.sum, upstream } : from, note, userId: by.userId, at: new Date(env.now()) }, STUDIO_TEXT_LIMITS.versions)
  await record(env, tx, by, 'studio.text.written', id, writtenDetails(version, folder, given))
  // a newer version was compared with the one before
  if (!given.came) await lookSoon(tx, id, new Date(env.now()))
  if (!tellsLater) await tellKeptWaits(env, tx, by.userId, 'skill', [id])
  return version
}
