/**
 * What people note about agents (LIB-1): who answers for them, folders and tags, one by one or for many at once, and the lists that a person
 * keeps. Every change writes its audit row in its own transaction. No row and no log line holds a name, a tag or a word that somebody typed.
 */
import type { OrgTx } from '@nexgile/db'
import {
  registryKeyOf, STUDIO_REGISTRY_LIMITS as L, type StudioFolder, type StudioOwnerInput, type StudioRegistryConflict, type StudioRegistryFilters, type StudioRegistryKeep, type StudioRegistryNote,
  type StudioRegistryNoted, type StudioRegistrySettings, type StudioRegistryView, type StudioRegistryViews,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import type { StudioActor, StudioEnv } from '../projects/service.ts'
import { person } from '../projects/store.ts'
import * as db from './store.ts'

export type RegistryEnv = Pick<StudioEnv, 'audit' | 'now'>
export interface Writer extends StudioActor {
  userId: string
}

export function record<A extends AuditAction>(env: RegistryEnv, tx: OrgTx, by: StudioActor, action: A, target: { type: string; id: string }, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: by.audit, action, target, outcome: 'success', ...by.meta, details }, tx)
}
export const registryOf = (tx: OrgTx) => ({ type: 'studio_registry', id: tx.orgId })

const conflict = (details: StudioRegistryConflict, message: string): ApiError => new ApiError('conflict', message, { details })
const full = (limit: string, max: number, message: string): ApiError => new ApiError('limit_reached', message, { details: { limit, max } })
const wrong = (field: string, reason: string, message: string): ApiError => new ApiError('validation_failed', message, { details: { field, reason } })

// ── folders ──────────────────────────────────────────────────────────────────

const nameTaken = (name: string): ApiError => conflict({ reason: 'name_taken', name }, `There is a folder "${name}" already.`)

export async function makeFolder(env: RegistryEnv, tx: OrgTx, by: Writer, { name }: { name: string }): Promise<StudioFolder> {
  await db.lockRegistry(tx)
  const folders = await db.listFolders(tx)
  const nameKey = registryKeyOf(name)
  const same = folders.find((folder) => folder.nameKey === nameKey)
  if (same) throw nameTaken(same.name)
  if (folders.length >= L.folders) throw full('studio_registry_folders', L.folders, `An organisation can have at most ${L.folders} folders. Delete one that nobody needs.`)
  const id = Bun.randomUUIDv7()
  await db.insertFolder(tx, { id, name, nameKey }, by.userId, new Date(env.now()))
  await record(env, tx, by, 'studio.registry.folder_changed', registryOf(tx), { folderId: id, change: 'made', agents: 0 })
  return { id, name }
}

const noFolder = () => new ApiError('not_found', 'There is no such folder.')

export async function renameFolder(env: RegistryEnv, tx: OrgTx, by: Writer, id: string, { name, before }: { name: string; before: string }): Promise<StudioFolder> {
  await db.lockRegistry(tx)
  const folders = await db.listFolders(tx)
  const folder = folders.find((one) => one.id === id)
  if (!folder) throw noFolder()
  if (folder.name === name) return { id, name }
  if (folder.name !== before) throw conflict({ reason: 'renamed', name: folder.name }, `Somebody named this folder "${folder.name}" meanwhile.`)
  const nameKey = registryKeyOf(name)
  const same = folders.find((one) => one.id !== id && one.nameKey === nameKey)
  if (same) throw nameTaken(same.name)
  await db.renameFolder(tx, { id, name, nameKey })
  await record(env, tx, by, 'studio.registry.folder_changed', registryOf(tx), { folderId: id, change: 'renamed', agents: 0 })
  return { id, name }
}

/** The agents in it stay, and lie in no folder. */
export async function deleteFolder(env: RegistryEnv, tx: OrgTx, by: Writer, id: string): Promise<void> {
  await db.lockRegistry(tx)
  if (!(await db.listFolders(tx)).some((folder) => folder.id === id)) throw noFolder()
  const agents = await db.deleteFolder(tx, id, by.userId, new Date(env.now()))
  await record(env, tx, by, 'studio.registry.folder_changed', registryOf(tx), { folderId: id, change: 'deleted', agents })
}

// ── notes ────────────────────────────────────────────────────────────────────

/** Refuses a folder that is not there and a person who is no member. */
export async function checkPlaces(tx: OrgTx, folder: string | null | undefined, owner: StudioOwnerInput | null | undefined): Promise<void> {
  if (folder && !(await db.listFolders(tx)).some(({ id }) => id === folder)) throw wrong('folder', 'no_folder', 'This folder is not there any more. Choose another one.')
  if (owner?.kind === 'person' && !(await db.isMember(tx, owner.id))) throw wrong('owner', 'no_member', 'This person is no member of the organisation. Choose somebody else.')
}

/** Tags as the organisation writes them already: whoever types "EU ONLY" gets the "EU only" that is there. */
export async function spelled(tx: OrgTx, tags: readonly string[]): Promise<string[]> {
  if (tags.length === 0) return []
  const known = new Map<string, string>()
  for (const tag of [...(await db.tagsInUse(tx)), ...tags]) {
    const key = registryKeyOf(tag)
    if (!known.has(key)) known.set(key, tag)
  }
  return [...new Set(tags.map(registryKeyOf))].map((key) => known.get(key)!)
}

type Now = Pick<db.Noted, 'folderId' | 'ownerId' | 'ownerRole' | 'tags' | 'revision' | 'changedBy' | 'changedByName'>
const NOTHING_YET: Now = { folderId: null, ownerId: null, ownerRole: null, tags: [], revision: 0, changedBy: null, changedByName: null }
export const ownerColumns = (owner: StudioOwnerInput | null) => ({ ownerId: owner?.kind === 'person' ? owner.id : null, ownerRole: owner?.kind === 'role' ? owner.name : null })

function nextOf(now: Now, { folder, owner }: Pick<z.output<typeof StudioRegistryNote>, 'folder' | 'owner'>, add: readonly string[], take: ReadonlySet<string>): db.NewNote {
  const left = now.tags.filter((tag) => !take.has(registryKeyOf(tag)))
  const has = new Set(left.map(registryKeyOf))
  return {
    folderId: folder === undefined ? now.folderId : folder,
    ...(owner === undefined ? { ownerId: now.ownerId, ownerRole: now.ownerRole } : ownerColumns(owner)),
    tags: [...left, ...add.filter((tag) => !has.has(registryKeyOf(tag)))],
  }
}
const isSame = (now: Now, next: db.NewNote): boolean =>
  now.folderId === next.folderId && now.ownerId === next.ownerId && now.ownerRole === next.ownerRole && now.tags.length === next.tags.length && now.tags.every((tag, nth) => tag === next.tags[nth])

/** All of them or none. A request that says what is noted already changes nothing, so the same one twice is no mistake. */
export async function note(env: RegistryEnv, tx: OrgTx, by: Writer, input: z.output<typeof StudioRegistryNote>): Promise<StudioRegistryNoted> {
  await db.lockRegistry(tx)
  await checkPlaces(tx, input.folder, input.owner)
  const add = await spelled(tx, input.addTags)
  const take = new Set(input.takeTags.map(registryKeyOf))
  const own = new Map(input.agents.flatMap((ref) => ('outsideId' in ref ? [] : [[`${ref.projectId} ${ref.agent}` as string, ref] as const])))
  const outside = new Map(input.agents.flatMap((ref) => ('outsideId' in ref ? [[ref.outsideId, ref] as const] : [])))

  const there = new Set((await db.thoseWithFiles(tx, [...own.values()])).map(({ projectId, agent }) => `${projectId} ${agent}`))
  const others = new Map((await db.listOutside(tx)).map((row) => [row.id, row]))
  const missing = [...own.keys()].filter((key) => !there.has(key)).length + [...outside.keys()].filter((id) => !others.has(id)).length
  if (missing > 0) throw new ApiError('not_found', missing === 1 ? 'One of these agents is not there any more. Load the list again.' : `${missing} of these agents are not there any more. Load the list again.`, { details: { reason: 'no_agent', total: missing } })

  const notes = new Map((await db.listNotes(tx)).map((row) => [`${row.projectId} ${row.agent}`, row]))
  const stale: Array<{ name: string; by: Now }> = []
  const changes = <R extends { revision: number }>(refs: ReadonlyMap<string, R>, nowOf: (key: string) => Now, nameOf: (key: string) => string) =>
    [...refs].flatMap(([key, ref]) => {
      const now = nowOf(key)
      const next = nextOf(now, input, add, take)
      if (isSame(now, next)) return []
      if (ref.revision !== now.revision) stale.push({ name: nameOf(key), by: now })
      return [{ ref, next }]
    })
  const ownChanges = changes(own, (key) => notes.get(key) ?? NOTHING_YET, (key) => own.get(key)!.agent)
  const outsideChanges = changes(outside, (id) => others.get(id)!, (id) => others.get(id)!.name)
  if (stale.length > 0) {
    throw conflict(
      { reason: 'changed', agents: stale.slice(0, 20).map(({ name, by: now }) => ({ name, by: person(now.changedBy, now.changedByName) })), total: stale.length },
      'Somebody noted something else about these agents meanwhile. Nothing was changed. Look at what is there now, then do it again.',
    )
  }
  const tooMany = [...ownChanges, ...outsideChanges].find(({ next }) => next.tags.length > L.tags)
  if (tooMany) throw full('studio_agent_tags', L.tags, `An agent can have at most ${L.tags} tags.`)

  const at = new Date(env.now())
  await db.writeNotes(tx, ownChanges.map(({ ref: { projectId, agent }, next }) => ({ projectId, agent, ...next })), by.userId, at)
  await db.writeOutsideNotes(tx, outsideChanges.map(({ ref: { outsideId }, next }) => ({ id: outsideId, ...next })), by.userId, at)
  const changed = ownChanges.length + outsideChanges.length
  if (changed > 0) {
    await record(env, tx, by, 'studio.registry.noted', registryOf(tx), {
      agents: changed, projects: [...new Set(ownChanges.map(({ ref }) => ref.projectId))].slice(0, 20),
      what: [...(input.folder !== undefined ? ['folder' as const] : []), ...(input.owner !== undefined ? ['owner' as const] : []), ...(add.length + take.size > 0 ? ['tags' as const] : [])],
      ...(input.owner !== undefined && { owner: input.owner === null ? 'nobody' : input.owner.kind }), ...(input.owner?.kind === 'person' && { ownerId: input.owner.id }),
    })
  }
  return { changed }
}

// ── views ────────────────────────────────────────────────────────────────────

const viewJson = ({ id, name, query }: db.ViewRow): StudioRegistryView => ({ id, name, filters: query })

export async function listViews(tx: OrgTx, userId: string): Promise<StudioRegistryViews> {
  return { views: (await db.listViews(tx, userId)).map(viewJson) }
}

export async function keepView(env: RegistryEnv, tx: OrgTx, { userId }: Writer, { name, filters, again }: z.output<typeof StudioRegistryKeep>): Promise<StudioRegistryView> {
  await db.lockViews(tx, userId)
  const views = await db.listViews(tx, userId)
  const nameKey = registryKeyOf(name)
  const same = views.find((view) => view.nameKey === nameKey)
  if (same && !again && !isSameView(same.query, filters)) throw conflict({ reason: 'name_taken', name: same.name }, `You have a view "${same.name}" already.`)
  if (!same && views.length >= L.views) throw full('studio_registry_views', L.views, `You can keep at most ${L.views} views. Delete one that you do not need.`)
  const view: db.ViewRow = { id: same?.id ?? Bun.randomUUIDv7(), name, nameKey, query: filters }
  await db.putView(tx, userId, view, new Date(env.now()))
  return viewJson(view)
}
const isSameView = (a: StudioRegistryFilters, b: StudioRegistryFilters): boolean => {
  const said = (filters: StudioRegistryFilters) => JSON.stringify(Object.entries(filters).filter(([, value]) => value !== undefined).toSorted(([x], [y]) => (x < y ? -1 : 1)))
  return said(a) === said(b)
}

export async function deleteView(tx: OrgTx, userId: string, id: string): Promise<void> {
  if (!(await db.deleteView(tx, userId, id))) throw new ApiError('not_found', 'You have no such view.')
}

// ── settings ─────────────────────────────────────────────────────────────────

export async function setSettings(env: RegistryEnv, tx: OrgTx, by: Writer, { ownersNeeded }: StudioRegistrySettings): Promise<StudioRegistrySettings> {
  await db.lockRegistry(tx)
  if ((await db.ownersNeeded(tx)) !== ownersNeeded) {
    await db.setOwnersNeeded(tx, ownersNeeded)
    await record(env, tx, by, 'studio.registry.settings_changed', registryOf(tx), { ownersNeeded })
  }
  return { ownersNeeded }
}
